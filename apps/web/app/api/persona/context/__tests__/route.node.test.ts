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
vi.mock('@/lib/persona-personality-store', () => {
  class PersonalityStoreError extends Error {
    constructor(readonly code: string, message: string, readonly currentVersion: number | null = null) {
      super(message);
    }
  }
  return { loadPersonaPersonality: vi.fn(), PersonalityStoreError };
});
vi.mock('@/lib/persona-memory-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/persona-memory-store')>();
  return { ...actual, listMemories: vi.fn(actual.listMemories) };
});
vi.mock('@/lib/persona-context-posts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/persona-context-posts')>();
  return { ...actual, recentPersonaPosts: vi.fn(actual.recentPersonaPosts) };
});

import { GET } from '../route';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, CALLER_RATE_LIMITS } from '@/lib/rate-limit';
import {
  PERSONA_CONTEXT_DESCRIPTION_MAX_CHARS,
  PERSONA_CONTEXT_LIFT_BASELINE_POSTS,
  PERSONA_CONTEXT_MEMORY_LIMIT,
  PERSONA_CONTEXT_METRIC_ROW_CAP,
  PERSONA_CONTEXT_POST_LIMIT,
  PERSONA_CONTEXT_TOTALS_WINDOW,
  PERSONA_CONTEXT_SPOKEN_TEXT_MAX_CHARS,
  PersonaContextResponseSchema,
} from '@/lib/contracts/persona-memory';
import { fakeSupabase, opArgs, type FakeCall, type FakeResult } from '../../__tests__/fake-supabase';
import { logger } from '@/lib/logger';
import { loadPersonaPersonality } from '@/lib/persona-personality-store';
import { PersonalityStoreError } from '@/lib/persona-personality-store';
import { listMemories } from '@/lib/persona-memory-store';
import { recentPersonaPosts } from '@/lib/persona-context-posts';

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

const BASELINE = ['b1', 'b2', 'b3', 'b4', 'b5'].map((suffix, index) => ({ id: `${suffix}-post`, views: (index + 1) * 100 }));
const VIDEO_URL = 'https://www.youtube.com/watch?v=abcdefghijk';
const TAGS = { face: 'persona', expression: 'happy', text: 'short', arrow: true, xMark: false, circle: false, background: 'red' };
const LONG_DESCRIPTION = 'word '.repeat(PERSONA_CONTEXT_DESCRIPTION_MAX_CHARS);

type TableName =
  | 'personas'
  | 'persona_memories'
  | 'schedules'
  | 'scheduled_posts'
  | 'baseline_posts'
  | 'post_metrics'
  | 'lift_metrics'
  | 'post_thumbnail_tags'
  | 'post_captions';
type Tables = Partial<Record<TableName, FakeResult>>;

function tableOf(call: FakeCall): TableName {
  if (call.table === 'scheduled_posts' && opArgs(call, 'select')[0]?.[0] === 'id') return 'baseline_posts';
  if (call.table === 'post_metrics' && opArgs(call, 'eq').some(([column, value]) => column === 'metrics_window' && value === '7d')) return 'lift_metrics';
  return call.table as TableName;
}

function setup(tables: Tables = {}) {
  const defaults: Required<Tables> = {
    personas: { data: { id: PERSONA_ID, name: 'Ana', bible: BIBLE, bible_updated_at: '2026-12-01T09:00:00.000Z' } },
    persona_memories: { data: [MEMORY], count: 1 },
    schedules: { data: [{ id: 'schedule-1' }, { id: 'schedule-2' }] },
    scheduled_posts: {
      data: [
        {
          id: POST_A,
          title: 'Market prices in Lisbon',
          description: 'Prices at the market.',
          status: 'published',
          slot_at: '2026-12-04T10:00:00Z',
          published_at: '2026-12-04T10:01:00Z',
          publish_outcomes: [{ provider: 'youtube', status: 'published', accountId: 'a1', videoUrl: VIDEO_URL, url: VIDEO_URL }],
          thumbnail_upload_id: null,
        },
        {
          id: POST_B,
          title: null,
          description: null,
          status: 'scheduled',
          slot_at: '2026-12-08T10:00:00Z',
          published_at: null,
          publish_outcomes: [],
          thumbnail_upload_id: null,
        },
      ],
    },
    baseline_posts: { data: [{ id: POST_A }] },
    post_thumbnail_tags: { data: [] },
    post_captions: { data: [] },
    post_metrics: {
      data: [
        metric(POST_A, { views: 100, likes: 10, comments: 1, average_view_percentage: 40.04, collected_at: '2026-12-05T10:00:00Z' }),
        metric(POST_A, { views: 900, likes: 30, comments: null, average_view_percentage: 55.06, collected_at: '2026-12-08T10:00:00Z' }),
        metric(POST_A, { provider: 'instagram', account_id: 'a2', external_id: 'm1', views: 50, likes: 5, comments: 2 }),
      ],
    },
    lift_metrics: { data: [] },
  };
  const { client, calls } = fakeSupabase((call: FakeCall) => ({ ...defaults, ...tables })[tableOf(call)]);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  const persona = tables.personas;
  if (persona?.error !== undefined) {
    vi.mocked(loadPersonaPersonality).mockRejectedValue(new PersonalityStoreError('storage', 'timeout'));
  } else if (persona?.data === null) {
    vi.mocked(loadPersonaPersonality).mockResolvedValue(null);
  } else if (persona !== undefined && typeof persona.data === 'object' && persona.data !== null && (persona.data as { bible?: { version?: number } }).bible?.version === 9) {
    vi.mocked(loadPersonaPersonality).mockRejectedValue(new PersonalityStoreError('storage', 'invalid stored personality'));
  } else {
    vi.mocked(loadPersonaPersonality).mockResolvedValue({
      name: 'Ana',
      markdown: '# Personality\n\n## Tone\n\nWarm and direct.\n',
      version: 1,
      updatedAt: '2026-12-01T09:00:00.000Z',
    });
  }
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token' },
    error: null,
  } as never);
  return { calls };
}

function metric(postId: string, fields: Record<string, unknown>) {
  return {
    post_id: postId,
    provider: 'youtube',
    account_id: 'a1',
    external_id: 'v1',
    metrics_window: '7d',
    views: null,
    likes: null,
    comments: null,
    average_view_percentage: null,
    collected_at: '2026-12-05T10:00:00Z',
    ...fields,
  };
}

function request(personaId: string | null = PERSONA_ID): Request {
  const query = personaId === null ? '' : `?personaId=${personaId}`;
  return new Request(`http://localhost/api/persona/context${query}`);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/persona/context', () => {
  it('returns the personality markdown, memories and recent posts with metrics summed per target', async () => {
    const { calls } = setup();
    const res = await GET(request());
    expect(res.status).toBe(200);
    const body = PersonaContextResponseSchema.parse(await res.json());
    expect(body.persona).toEqual({ id: PERSONA_ID, name: 'Ana' });
    expect(body.personalityMarkdown).toBe('# Personality\n\n## Tone\n\nWarm and direct.\n');
    expect(body.personalityUpdatedAt).toBe('2026-12-01T09:00:00.000Z');
    expect(body.memories.map((memory) => memory.id)).toEqual([MEMORY.id]);
    expect(body.recentPosts).toEqual([
      {
        id: POST_A,
        title: 'Market prices in Lisbon',
        status: 'published',
        slotAt: '2026-12-04T10:00:00Z',
        publishedAt: '2026-12-04T10:01:00Z',
        views: 950,
        likes: 35,
        comments: 3,
        description: 'Prices at the market.',
        thumbnailUrl: 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg',
        thumbnailTags: null,
        spokenText: null,
        scriptMismatch: null,
        averageViewPercentage: 55.1,
        viewsLift: null,
      },
      {
        id: POST_B,
        title: null,
        status: 'scheduled',
        slotAt: '2026-12-08T10:00:00Z',
        publishedAt: null,
        views: null,
        likes: null,
        comments: null,
        description: null,
        thumbnailUrl: null,
        thumbnailTags: null,
        spokenText: null,
        scriptMismatch: null,
        averageViewPercentage: null,
        viewsLift: null,
      },
    ]);
    const memories = calls.find((call) => call.table === 'persona_memories') as FakeCall;
    expect(opArgs(memories, 'limit')).toEqual([[PERSONA_CONTEXT_MEMORY_LIMIT]]);
    const posts = calls.find((call) => tableOf(call) === 'scheduled_posts') as FakeCall;
    expect(opArgs(posts, 'in')).toEqual([['schedule_id', ['schedule-1', 'schedule-2']]]);
    expect(opArgs(posts, 'limit')).toEqual([[PERSONA_CONTEXT_POST_LIMIT]]);
    const baseline = calls.find((call) => tableOf(call) === 'baseline_posts') as FakeCall;
    expect(opArgs(baseline, 'eq')).toContainEqual(['status', 'published']);
    expect(opArgs(baseline, 'limit')).toEqual([[PERSONA_CONTEXT_LIFT_BASELINE_POSTS]]);
    expect(vi.mocked(applyRateLimit).mock.calls[0]?.[1]).toBe(CALLER_RATE_LIMITS.personaMemory.browser);
  });

  it('adds the tags, the caption excerpt, the trimmed description and the lift against the persona median', async () => {
    const spoken = 'palavra '.repeat(PERSONA_CONTEXT_SPOKEN_TEXT_MAX_CHARS);
    setup({
      scheduled_posts: {
        data: [
          {
            id: POST_A,
            title: 'Market prices in Lisbon',
            description: LONG_DESCRIPTION,
            status: 'published',
            slot_at: '2026-12-04T10:00:00Z',
            published_at: '2026-12-04T10:01:00Z',
            publish_outcomes: [],
            thumbnail_upload_id: null,
          },
        ],
      },
      baseline_posts: { data: [{ id: POST_A }, ...BASELINE.map((post) => ({ id: post.id }))] },
      lift_metrics: {
        data: [metric(POST_A, { views: 600 }), ...BASELINE.map((post) => metric(post.id, { external_id: post.id, views: post.views }))],
      },
      post_thumbnail_tags: { data: [{ scheduled_post_id: POST_A, tags: TAGS, source: 'owner', updated_at: '2026-12-06T10:00:00Z' }] },
      post_captions: {
        data: [
          {
            scheduled_post_id: POST_A,
            status: 'ok',
            raw_text: `1\n00:00:00,000 --> 00:00:02,000\n${spoken}\n`,
            text_purge_after: '2099-01-01T00:00:00Z',
            script_similarity: 0.2,
            script_mismatch: true,
          },
        ],
      },
    });
    const body = PersonaContextResponseSchema.parse(await (await GET(request())).json());
    const [post] = body.recentPosts;
    expect(post.thumbnailTags).toEqual(TAGS);
    expect(post.thumbnailUrl).toBeNull();
    expect(post.scriptMismatch).toBe(true);
    expect(post.viewsLift).toBe(2);
    expect(Array.from(post.description ?? 'missing')).toHaveLength(PERSONA_CONTEXT_DESCRIPTION_MAX_CHARS);
    expect(post.description?.endsWith('…')).toBe(true);
    expect(Array.from(post.spokenText ?? 'missing')).toHaveLength(PERSONA_CONTEXT_SPOKEN_TEXT_MAX_CHARS);
    expect(post.spokenText?.startsWith('palavra palavra')).toBe(true);
  });

  it('leaves the lift empty with fewer than the compared minimum of other published posts', async () => {
    setup({
      baseline_posts: { data: [{ id: POST_A }, ...BASELINE.slice(1).map((post) => ({ id: post.id }))] },
      lift_metrics: {
        data: [metric(POST_A, { views: 600 }), ...BASELINE.map((post) => metric(post.id, { external_id: post.id, views: post.views }))],
      },
    });
    const body = PersonaContextResponseSchema.parse(await (await GET(request())).json());
    expect(body.recentPosts.map((post) => post.viewsLift)).toEqual([null, null]);
  });

  it('keeps the caption facts empty when the caption text was purged', async () => {
    setup({
      post_captions: {
        data: [
          { scheduled_post_id: POST_A, status: 'ok', raw_text: null, text_purge_after: '2026-12-01T00:00:00Z', script_similarity: 0.9, script_mismatch: false },
        ],
      },
    });
    const body = PersonaContextResponseSchema.parse(await (await GET(request())).json());
    expect(body.recentPosts[0]).toMatchObject({ spokenText: null, scriptMismatch: false });
  });

  it('returns no posts when the persona has no schedule, without reading posts', async () => {
    const { calls } = setup({ schedules: { data: [] } });
    const body = PersonaContextResponseSchema.parse(await (await GET(request())).json());
    expect(body.recentPosts).toEqual([]);
    expect(calls.some((call) => call.table === 'scheduled_posts')).toBe(false);
  });

  it('reads the lift from the fixed window on YouTube only, from published posts with a publish time', async () => {
    const { calls } = setup();
    await GET(request());
    const lift = calls.find((call) => tableOf(call) === 'lift_metrics') as FakeCall;
    expect(opArgs(lift, 'eq')).toEqual(expect.arrayContaining([['metrics_window', '7d'], ['provider', 'youtube']]));
    expect(opArgs(lift, 'limit')).toEqual([[PERSONA_CONTEXT_METRIC_ROW_CAP + 1]]);
    const totals = calls.find((call) => tableOf(call) === 'post_metrics') as FakeCall;
    expect(opArgs(totals, 'eq')).toEqual(expect.arrayContaining([['metrics_window', PERSONA_CONTEXT_TOTALS_WINDOW]]));
    expect(opArgs(totals, 'limit')).toEqual([[PERSONA_CONTEXT_METRIC_ROW_CAP + 1]]);
    const baseline = calls.find((call) => tableOf(call) === 'baseline_posts') as FakeCall;
    expect(opArgs(baseline, 'not')).toEqual([['published_at', 'is', null]]);
  });

  it('leaves the lift empty when the post has no reading in the lift window', async () => {
    setup({
      baseline_posts: { data: [{ id: POST_A }, ...BASELINE.map((post) => ({ id: post.id }))] },
      lift_metrics: {
        data: [
          metric(POST_A, { metrics_window: '24h', views: 600 }),
          ...BASELINE.map((post) => metric(post.id, { external_id: post.id, views: post.views })),
        ],
      },
    });
    const body = PersonaContextResponseSchema.parse(await (await GET(request())).json());
    expect(body.recentPosts[0]?.viewsLift).toBeNull();
  });

  it('leaves the lift empty and logs when the lift readings pass the row cap', async () => {
    const warn = vi.spyOn(logger, 'warn');
    setup({
      baseline_posts: { data: [{ id: POST_A }, ...BASELINE.map((post) => ({ id: post.id }))] },
      lift_metrics: {
        data: [
          metric(POST_A, { views: 600 }),
          ...BASELINE.map((post) => metric(post.id, { external_id: post.id, views: post.views })),
          ...Array.from({ length: PERSONA_CONTEXT_METRIC_ROW_CAP - BASELINE.length }, (_, index) =>
            metric('filler-post', { external_id: `f${index}`, views: 1 }),
          ),
        ],
      },
    });
    const body = PersonaContextResponseSchema.parse(await (await GET(request())).json());
    expect(body.recentPosts[0]?.viewsLift).toBeNull();
    expect(warn).toHaveBeenCalledWith('[persona-context] lift metrics truncated, lift left empty', expect.objectContaining({ cap: PERSONA_CONTEXT_METRIC_ROW_CAP }));
  });

  it('leaves the post totals empty when the post metrics pass the row cap', async () => {
    const warn = vi.spyOn(logger, 'warn');
    setup({
      post_metrics: {
        data: Array.from({ length: PERSONA_CONTEXT_METRIC_ROW_CAP + 1 }, (_, index) =>
          metric(POST_A, { external_id: `v${index}`, views: 7 }),
        ),
      },
    });
    const response = await GET(request());
    expect(response.status).toBe(200);
    const body = PersonaContextResponseSchema.parse(await response.json());
    expect(body.recentPosts[0]?.id).toBe(POST_A);
    expect(body.recentPosts[0]?.views).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      '[persona-context] post metrics truncated, totals left empty',
      expect.objectContaining({ cap: PERSONA_CONTEXT_METRIC_ROW_CAP, posts: 2 }),
    );
  });

  it('answers 404 for an unknown persona and 400 without personaId', async () => {
    setup({ personas: { data: null } });
    expect((await GET(request())).status).toBe(404);
    setup();
    expect((await GET(request(null))).status).toBe(400);
  });

  it.each(['persona_memories', 'schedules', 'scheduled_posts', 'baseline_posts', 'post_metrics', 'lift_metrics', 'post_thumbnail_tags', 'post_captions', 'personas'] as const)('answers 500 when %s fails', async (table) => {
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

  it('answers the personality failure when the personality load throws a store error', async () => {
    setup({ personas: { error: { code: '57014', message: 'timeout' } } });
    const res = await GET(request());
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: 'Failed to load or save the persona personality.' });
  });

  it('rethrows a memories failure instead of masking it as a personality failure', async () => {
    setup();
    vi.mocked(listMemories).mockRejectedValueOnce(new Error('memories boom'));
    await expect(GET(request())).rejects.toThrow('memories boom');
  });

  it('rethrows a recent posts failure instead of masking it as a personality failure', async () => {
    setup();
    vi.mocked(recentPersonaPosts).mockRejectedValueOnce(new Error('posts boom'));
    await expect(GET(request())).rejects.toThrow('posts boom');
  });

  it('answers the context failure when the memories lookup fails', async () => {
    setup({ persona_memories: { error: { code: '57014', message: 'timeout' } } });
    const res = await GET(request());
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: 'Failed to load the persona context.' });
  });

  it('answers the context failure when the recent posts lookup fails', async () => {
    setup({ schedules: { error: { code: '57014', message: 'timeout' } } });
    const res = await GET(request());
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: 'Failed to load the persona context.' });
  });
});
