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

import { GET } from '../route';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, CALLER_RATE_LIMITS } from '@/lib/rate-limit';
import {
  PERSONA_CONTEXT_MEMORY_LIMIT,
  PERSONA_CONTEXT_POST_LIMIT,
  PersonaContextResponseSchema,
} from '@/lib/contracts/persona-memory';
import { fakeSupabase, opArgs, type FakeCall, type FakeResult } from '../../__tests__/fake-supabase';

const USER_ID = 'user-uuid-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const POST_A = '44444444-4444-4444-8444-444444444444';
const POST_B = '55555555-5555-4555-8555-555555555555';
const BIBLE = { version: 1, tone: 'Warm and direct.' };
const MEMORY = {
  id: '33333333-3333-4333-8333-333333333333',
  persona_id: PERSONA_ID,
  kind: 'decision',
  content: 'Never talk politics.',
  source: 'web',
  pinned: true,
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
};

type Tables = Partial<Record<'personas' | 'persona_memories' | 'schedules' | 'scheduled_posts' | 'post_metrics', FakeResult>>;

function setup(tables: Tables = {}) {
  const defaults: Required<Tables> = {
    personas: { data: { id: PERSONA_ID, name: 'Ana', bible: BIBLE, bible_updated_at: '2026-12-01T09:00:00.000Z' } },
    persona_memories: { data: [MEMORY], count: 1 },
    schedules: { data: [{ id: 'schedule-1' }, { id: 'schedule-2' }] },
    scheduled_posts: {
      data: [
        { id: POST_A, title: 'Market prices in Lisbon', status: 'published', slot_at: '2026-12-04T10:00:00Z', published_at: '2026-12-04T10:01:00Z' },
        { id: POST_B, title: null, status: 'scheduled', slot_at: '2026-12-08T10:00:00Z', published_at: null },
      ],
    },
    post_metrics: {
      data: [
        { post_id: POST_A, provider: 'youtube', account_id: 'a1', external_id: 'v1', views: 100, likes: 10, comments: 1 },
        { post_id: POST_A, provider: 'youtube', account_id: 'a1', external_id: 'v1', views: 900, likes: 30, comments: null },
        { post_id: POST_A, provider: 'instagram', account_id: 'a2', external_id: 'm1', views: 50, likes: 5, comments: 2 },
      ],
    },
  };
  const { client, calls } = fakeSupabase((call: FakeCall) => ({ ...defaults, ...tables })[call.table as keyof Tables] ?? {});
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token' },
    error: null,
  } as never);
  return { calls };
}

function request(personaId: string | null = PERSONA_ID): Request {
  const query = personaId === null ? '' : `?personaId=${personaId}`;
  return new Request(`http://localhost/api/persona/context${query}`);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/persona/context', () => {
  it('returns the bible, memories and recent posts with metrics summed per target', async () => {
    const { calls } = setup();
    const res = await GET(request());
    expect(res.status).toBe(200);
    const body = PersonaContextResponseSchema.parse(await res.json());
    expect(body.persona).toEqual({ id: PERSONA_ID, name: 'Ana' });
    expect(body.bible).toEqual(BIBLE);
    expect(body.memories.map((memory) => memory.id)).toEqual([MEMORY.id]);
    expect(body.recentPosts).toEqual([
      { id: POST_A, title: 'Market prices in Lisbon', status: 'published', slotAt: '2026-12-04T10:00:00Z', publishedAt: '2026-12-04T10:01:00Z', views: 950, likes: 35, comments: 3 },
      { id: POST_B, title: null, status: 'scheduled', slotAt: '2026-12-08T10:00:00Z', publishedAt: null, views: null, likes: null, comments: null },
    ]);
    const memories = calls.find((call) => call.table === 'persona_memories') as FakeCall;
    expect(opArgs(memories, 'limit')).toEqual([[PERSONA_CONTEXT_MEMORY_LIMIT]]);
    const posts = calls.find((call) => call.table === 'scheduled_posts') as FakeCall;
    expect(opArgs(posts, 'in')).toEqual([['schedule_id', ['schedule-1', 'schedule-2']]]);
    expect(opArgs(posts, 'limit')).toEqual([[PERSONA_CONTEXT_POST_LIMIT]]);
    expect(vi.mocked(applyRateLimit).mock.calls[0]?.[1]).toBe(CALLER_RATE_LIMITS.personaMemory.browser);
  });

  it('returns no posts when the persona has no schedule, without reading posts', async () => {
    const { calls } = setup({ schedules: { data: [] } });
    const body = PersonaContextResponseSchema.parse(await (await GET(request())).json());
    expect(body.recentPosts).toEqual([]);
    expect(calls.some((call) => call.table === 'scheduled_posts')).toBe(false);
  });

  it('keeps the posts without metrics when the metrics read fails', async () => {
    setup({ post_metrics: { error: { code: '57014', message: 'timeout' } } });
    const body = PersonaContextResponseSchema.parse(await (await GET(request())).json());
    expect(body.recentPosts.map((post) => post.views)).toEqual([null, null]);
  });

  it('answers 404 for an unknown persona and 400 without personaId', async () => {
    setup({ personas: { data: null } });
    expect((await GET(request())).status).toBe(404);
    setup();
    expect((await GET(request(null))).status).toBe(400);
  });

  it.each(['persona_memories', 'schedules', 'scheduled_posts', 'personas'] as const)('answers 500 when %s fails', async (table) => {
    setup({ [table]: { error: { code: '57014', message: 'timeout' } } });
    expect((await GET(request())).status).toBe(500);
  });

  it('answers 500 for a stored bible that no longer validates', async () => {
    setup({ personas: { data: { id: PERSONA_ID, name: 'Ana', bible: { version: 9 }, bible_updated_at: null } } });
    expect((await GET(request())).status).toBe(500);
  });

  it('answers 401 without a session', async () => {
    setup();
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    } as never);
    expect((await GET(request())).status).toBe(401);
  });
});
