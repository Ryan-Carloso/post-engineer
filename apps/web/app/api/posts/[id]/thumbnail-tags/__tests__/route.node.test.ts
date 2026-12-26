import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn(async () => null) };
});
const posthogMock = vi.hoisted(() => ({
  capture: vi.fn(),
  captureAs: vi.fn(),
  captureException: vi.fn(),
  captureExceptionAs: vi.fn(),
}));
vi.mock('@/lib/posthog-server', () => ({ getPostHogServer: vi.fn(() => posthogMock) }));

import { PUT } from '../route';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, CALLER_RATE_LIMITS } from '@/lib/rate-limit';
import { ERROR_CODES } from '@/lib/error-codes';
import { setThumbnailTags, THUMBNAIL_TAGS_YOUTUBE_ONLY } from '@/lib/contracts/thumbnail-tags';
import { fakeSupabase, opArgs, type FakeCall, type FakeResult } from '../../../../persona/__tests__/fake-supabase';

const USER_ID = 'user-uuid-1';
const POST_ID = '44444444-4444-4444-8444-444444444444';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PERSONA = '22222222-2222-4222-8222-222222222222';
const TAGS = { face: 'persona', expression: 'surprised', text: 'short', arrow: true, xMark: false, circle: true, background: 'yellow' };

interface Setup {
  post?: FakeResult;
  schedule?: FakeResult;
  rpc?: { data: unknown; error: { code?: string; message: string } | null };
  auth?: Record<string, unknown>;
}

function setup(options: Setup = {}) {
  const tables: Record<string, FakeResult> = {
    scheduled_posts: options.post ?? { data: { schedule_id: 'schedule-1', publish_outcomes: [] } },
    schedules: options.schedule ?? { data: { persona_id: PERSONA_ID, providers: ['youtube'] } },
    post_thumbnail_tags: { data: [{ scheduled_post_id: POST_ID, tags: TAGS, source: 'owner', updated_at: '2026-12-20T10:00:00Z' }] },
  };
  const { client, calls } = fakeSupabase((call: FakeCall) => tables[call.table] ?? {});
  const rpc = vi.fn(async () => options.rpc ?? { data: [{ tags: TAGS, source: 'owner', updated_at: '2026-12-20T10:00:00Z' }], error: null });
  vi.mocked(createSupabaseServiceClient).mockReturnValue({ ...client, rpc } as never);
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: options.auth ?? { userId: USER_ID, accessToken: 'token' },
    error: null,
  } as never);
  return { calls, rpc };
}

function put(body: unknown, id = POST_ID): Promise<Response> {
  return PUT(
    new Request(`http://localhost/api/posts/${id}/thumbnail-tags`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

const API_KEY = { userId: USER_ID, isApiKey: true, keyId: 'key-1' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PUT /api/posts/[id]/thumbnail-tags', () => {
  it('saves the owner tags from a browser session', async () => {
    const { rpc } = setup();
    const res = await put({ tags: TAGS });
    expect(res.status).toBe(200);
    const body = setThumbnailTags.response.parse(await res.json());
    expect(body.thumbnailTags).toEqual({ tags: TAGS, source: 'owner', updatedAt: '2026-12-20T10:00:00Z' });
    expect(rpc).toHaveBeenCalledWith('set_post_thumbnail_tags', { p_user_id: USER_ID, p_post_id: POST_ID, p_tags: TAGS, p_source: 'owner' });
    expect(vi.mocked(applyRateLimit).mock.calls[0]?.[1]).toBe(CALLER_RATE_LIMITS.thumbnailTags.browser);
  });

  it.each([
    ['an API key', { userId: USER_ID, isApiKey: true, keyId: 'key-1' }],
    ['an OAuth client', { userId: USER_ID, isOAuth: true }],
  ])('writes as the agent for %s', async (_label, auth) => {
    const { rpc } = setup({ auth, rpc: { data: [{ tags: TAGS, source: 'agent', updated_at: '2026-12-20T10:00:00Z' }], error: null } });
    expect((await put({ tags: TAGS })).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('set_post_thumbnail_tags', expect.objectContaining({ p_source: 'agent' }));
    expect(vi.mocked(applyRateLimit).mock.calls[0]?.[1]).toBe(CALLER_RATE_LIMITS.thumbnailTags.machine);
  });

  it('answers 409 with the owner tags when an agent writes over them', async () => {
    setup({ auth: API_KEY, rpc: { data: [], error: null } });
    const res = await put({ tags: TAGS });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      code: ERROR_CODES.THUMBNAIL_TAGS_OWNER_SET,
      field: 'tags',
      thumbnailTags: { tags: TAGS, source: 'owner', updatedAt: '2026-12-20T10:00:00Z' },
    });
  });

  it('lets an API key tag a post of any persona of its owner', async () => {
    const { calls } = setup({ auth: API_KEY });
    expect((await put({ tags: TAGS })).status).toBe(200);
    const schedule = calls.find((call) => call.table === 'schedules') as FakeCall;
    expect(opArgs(schedule, 'eq')).toEqual([['id', 'schedule-1'], ['user_id', USER_ID]]);
  });

  it.each([
    ['another persona of the owner', { data: { persona_id: OTHER_PERSONA, providers: ['youtube'] } }],
    ['a schedule with no persona', { data: { persona_id: null, providers: ['youtube'] } }],
  ])('lets an API key tag a post for %s', async (_label, schedule) => {
    const { rpc } = setup({ auth: API_KEY, schedule });
    const res = await put({ tags: TAGS });
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalled();
  });

  it('hides the post when the schedule is missing', async () => {
    const { rpc } = setup({ auth: API_KEY, schedule: { data: null } });
    const res = await put({ tags: TAGS });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: ERROR_CODES.POST_NOT_FOUND });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('tags a post whose schedule no longer lists YouTube but that has a YouTube outcome', async () => {
    const { rpc } = setup({
      post: { data: { schedule_id: 'schedule-1', publish_outcomes: [{ provider: 'youtube', accountId: 'UC1', video: 'v1', status: 'published' }] } },
      schedule: { data: { persona_id: PERSONA_ID, providers: ['instagram'] } },
    });
    expect((await put({ tags: TAGS })).status).toBe(200);
    expect(rpc).toHaveBeenCalled();
  });

  it.each([
    ['an API key', API_KEY],
    ['a browser session', { userId: USER_ID, accessToken: 'token' }],
  ])('answers 400 for a post with no YouTube target or outcome from %s', async (_label, auth) => {
    const { rpc } = setup({
      auth,
      post: { data: { schedule_id: 'schedule-1', publish_outcomes: [{ provider: 'instagram', accountId: 'ig1', video: 'v1', status: 'published' }] } },
      schedule: { data: { persona_id: PERSONA_ID, providers: ['instagram'] } },
    });
    const res = await put({ tags: TAGS });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'id',
      error: `${THUMBNAIL_TAGS_YOUTUBE_ONLY}.`,
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('answers 404 for a post of another user without reading the schedule', async () => {
    const { calls, rpc } = setup({ post: { data: null } });
    expect((await put({ tags: TAGS })).status).toBe(404);
    expect(calls.some((call) => call.table === 'schedules')).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['a value outside the list', { tags: { ...TAGS, background: 'purple' } }, 'body.tags.background'],
    ['an expression without a face', { tags: { ...TAGS, face: 'none' } }, 'body.tags.expression'],
    ['a missing tag', { tags: { ...TAGS, circle: undefined } }, 'body.tags.circle'],
    ['an unknown tag', { tags: { ...TAGS, logo: true } }, 'body.tags'],
    ['an unknown field', { tags: TAGS, postId: POST_ID }, 'body'],
  ])('answers 400 for %s', async (_label, body, field) => {
    const { rpc } = setup();
    const res = await put(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED, field });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('answers 400 for a post id that is not a UUID and for a body that is not JSON', async () => {
    setup();
    expect((await put({ tags: TAGS }, 'not-a-uuid')).status).toBe(400);
    expect((await put('{oops')).status).toBe(400);
  });

  it('answers 404 when the post is deleted before the save', async () => {
    setup({ rpc: { data: null, error: { code: 'PT404', message: 'post not found' } } });
    const res = await put({ tags: TAGS });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: ERROR_CODES.POST_NOT_FOUND, field: 'id' });
  });

  it('answers 500 when the save fails', async () => {
    setup({ rpc: { data: null, error: { message: 'timeout' } } });
    expect((await put({ tags: TAGS })).status).toBe(500);
  });

  it('answers 401 without a session', async () => {
    setup();
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    } as never);
    expect((await put({ tags: TAGS })).status).toBe(401);
  });
});
