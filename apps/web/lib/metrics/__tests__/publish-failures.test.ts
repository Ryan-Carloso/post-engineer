import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import {
  PARETO_TOP_LIMIT,
  computePublishFailurePareto,
  failureCategoryOf,
  fetchPublishFailures,
  type FailurePostInput,
} from '../publish-failures';
import type { PublishFailuresQuery } from '../metrics-query';
import { postsTableFake, SERVER_ROW_CAP } from '@/test/posts-table-fake';

const NOW = new Date('2026-10-22T12:00:00.000Z');
const PERSONA = '11111111-2222-4333-8444-555555555555';
const OTHER_PERSONA = '22222222-3333-4444-5555-666666666666';
const RECENT = '2026-10-20T12:00:00.000Z';

function query(overrides: Partial<PublishFailuresQuery> = {}): PublishFailuresQuery {
  return { period: '28d', personaId: null, accountId: null, provider: null, ...overrides };
}

function outcome(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { provider: 'youtube', accountId: 'yt-1', status: 'failed', code: 'token_expired', ...overrides };
}

function post(overrides: Partial<FailurePostInput> = {}): FailurePostInput {
  return {
    id: 'post-1',
    personaId: PERSONA,
    slotAt: RECENT,
    status: 'failed',
    outcomes: [outcome()],
    ...overrides,
  };
}

function compute(
  posts: FailurePostInput[],
  overrides: Partial<PublishFailuresQuery> = {},
): ReturnType<typeof computePublishFailurePareto> {
  return computePublishFailurePareto({ posts, query: query(overrides), now: NOW });
}

describe('failureCategoryOf', () => {
  it.each([
    ['token_expired', 'auth'],
    ['token_missing', 'auth'],
    ['invalid_token', 'auth'],
    ['invalid_credentials', 'auth'],
    ['disconnected', 'auth'],
    ['email_not_verified', 'auth'],
    ['unauthorized', 'auth'],
    ['account_suspended', 'auth'],
    ['insufficient_scopes', 'auth'],
    ['access_lapsed', 'auth'],
    ['provider_app_trial', 'provider'],
    ['access_lapsed_kept', 'auth'],
    ['access_lapsed_removed', 'auth'],
    ['upload_limit', 'rate_limit'],
    ['rate_limited', 'rate_limit'],
    ['transient', 'provider'],
    ['retries_exhausted', 'provider'],
    ['publish_rejected', 'provider'],
    ['content_rejected', 'validation'],
    ['validation', 'validation'],
    ['something_new', 'other'],
    ['publish_unknown', 'provider'],
  ] as const)('maps code %s to %s', (code, category) => {
    expect(failureCategoryOf({ provider: 'youtube', code })).toBe(category);
  });

  it('falls back to a legacy errorCode field when code is absent', () => {
    expect(failureCategoryOf({ provider: 'youtube', errorCode: 'content_rejected' })).toBe('validation');
    expect(failureCategoryOf({ provider: 'youtube', errorCode: 'token_expired' })).toBe('auth');
  });

  it('falls back to numeric status fields when no code is recorded', () => {
    expect(failureCategoryOf({ provider: 'youtube', httpStatus: 401 })).toBe('auth');
    expect(failureCategoryOf({ provider: 'youtube', statusCode: 429 })).toBe('rate_limit');
    expect(failureCategoryOf({ provider: 'youtube', httpStatus: 503 })).toBe('provider');
    expect(failureCategoryOf({ provider: 'youtube', httpStatus: 408 })).toBe('provider');
  });

  it('maps a Meta providerCode 190 to auth', () => {
    expect(failureCategoryOf({ provider: 'instagram', providerCode: 190 })).toBe('auth');
    expect(failureCategoryOf({ provider: 'facebook', providerCode: 190 })).toBe('auth');
    expect(failureCategoryOf({ provider: 'threads', providerCode: 190 })).toBe('auth');
    expect(failureCategoryOf({ provider: 'youtube', providerCode: 190 })).toBe('provider');
  });

  it('maps Meta rate-limit provider codes through the fallback classifier', () => {
    expect(failureCategoryOf({ provider: 'instagram', providerCode: 613 })).toBe('rate_limit');
  });

  it('returns other when neither code nor numeric status is present', () => {
    expect(failureCategoryOf({ provider: 'youtube' })).toBe('other');
    expect(failureCategoryOf({ provider: 'youtube', code: '' })).toBe('other');
    expect(failureCategoryOf({ provider: 'youtube', code: null })).toBe('other');
  });

  it('never classifies from raw error text', () => {
    expect(failureCategoryOf({ provider: 'youtube', error: 'token expired revoked quota exceeded' })).toBe('other');
  });
});

describe('computePublishFailurePareto', () => {
  it('counts one failed outcome per network outcome', () => {
    const result = compute([
      post({
        outcomes: [
          outcome({ provider: 'youtube', code: 'token_expired' }),
          outcome({ provider: 'instagram', accountId: 'ig-1', code: 'upload_limit' }),
          outcome({ provider: 'youtube', code: 'token_expired' }),
        ],
      }),
    ]);
    expect(result.total).toBe(3);
    expect(result.bars).toEqual([
      { provider: 'youtube', category: 'auth', count: 2, cumulativePct: 66.7 },
      { provider: 'instagram', category: 'rate_limit', count: 1, cumulativePct: 100 },
    ]);
  });

  it('counts failed outcomes of partially published posts', () => {
    const result = compute([
      post({
        status: 'published',
        outcomes: [
          outcome({ status: 'published', code: null }),
          outcome({ provider: 'instagram', accountId: 'ig-1', code: 'content_rejected' }),
        ],
      }),
    ]);
    expect(result.total).toBe(1);
    expect(result.bars[0]).toEqual({ provider: 'instagram', category: 'validation', count: 1, cumulativePct: 100 });
  });

  it('does not count a failed post without usable outcomes', () => {
    const result = compute([
      post({ id: 'a', outcomes: [] }),
      post({ id: 'b', outcomes: [outcome({ status: 'published' })] }),
      post({ id: 'c', outcomes: ['junk', null, 42] }),
      post({ id: 'd', outcomes: [outcome({ provider: 'not-a-network' })] }),
    ]);
    expect(result).toEqual({ period: '28d', bars: [], total: 0, truncated: false });
  });

  it('ignores posts that are not failed or published', () => {
    const result = compute([post({ status: 'publishing' }), post({ status: 'ready' })]);
    expect(result.total).toBe(0);
  });

  it('ignores retrying outcomes', () => {
    const result = compute([post({ outcomes: [outcome({ status: 'retrying', code: 'upload_limit' })] })]);
    expect(result.total).toBe(0);
  });

  it('sorts bars descending with a deterministic tie-break', () => {
    const result = compute([
      post({
        outcomes: [
          outcome({ provider: 'youtube', code: 'transient' }),
          outcome({ provider: 'instagram', accountId: 'i', code: 'transient' }),
          outcome({ provider: 'youtube', code: 'content_rejected' }),
          outcome({ provider: 'youtube', code: 'token_expired' }),
        ],
      }),
    ]);
    expect(result.bars.map((bar) => `${bar.provider}:${bar.category}`)).toEqual([
      'instagram:provider',
      'youtube:auth',
      'youtube:provider',
      'youtube:validation',
    ]);
    expect(result.bars.map((bar) => bar.cumulativePct)).toEqual([25, 50, 75, 100]);
  });

  it('folds the long tail beyond the top limit into one other bucket', () => {
    const providers = ['youtube', 'instagram', 'threads', 'facebook', 'pinterest', 'bluesky', 'linkedin'] as const;
    const posts: FailurePostInput[] = [];
    let serial = 0;
    providers.forEach((provider, providerIndex) => {
      for (const code of ['transient', 'token_expired'] as const) {
        serial += 1;
        posts.push(post({
          id: `post-${serial}`,
          outcomes: [outcome({ provider, accountId: `acct-${providerIndex}-${code}`, code })],
        }));
      }
    });
    const result = compute(posts);
    expect(PARETO_TOP_LIMIT).toBe(8);
    expect(result.bars).toHaveLength(9);
    expect(result.bars[8]).toEqual({ provider: null, category: 'other', count: 6, cumulativePct: 100 });
    expect(result.total).toBe(14);
  });

  it('emits no other bucket when there are exactly the top-limit groups', () => {
    const posts: FailurePostInput[] = [];
    let serial = 0;
    for (const provider of ['youtube', 'instagram'] as const) {
      for (const code of ['token_expired', 'upload_limit', 'transient', 'content_rejected'] as const) {
        serial += 1;
        posts.push(post({ id: `post-${serial}`, outcomes: [outcome({ provider, accountId: `acct-${serial}`, code })] }));
      }
    }
    const result = compute(posts);
    expect(result.bars).toHaveLength(PARETO_TOP_LIMIT);
    expect(result.bars.every((bar) => bar.provider !== null)).toBe(true);
    expect(result.bars[result.bars.length - 1]?.cumulativePct).toBe(100);
    expect(result.total).toBe(8);
  });

  it('still counts every failure when many published posts surround them', () => {
    const posts: FailurePostInput[] = [];
    for (let index = 0; index < 200; index += 1) {
      posts.push(post({
        id: `pub-${index}`,
        status: 'published',
        outcomes: [outcome({ status: 'published', code: null })],
      }));
    }
    posts.push(post({ id: 'fail-1' }));
    posts.push(post({ id: 'fail-2', outcomes: [outcome({ code: 'upload_limit' })] }));
    const result = compute(posts);
    expect(result).toEqual({
      period: '28d',
      bars: [
        { provider: 'youtube', category: 'auth', count: 1, cumulativePct: 50 },
        { provider: 'youtube', category: 'rate_limit', count: 1, cumulativePct: 100 },
      ],
      total: 2,
      truncated: false,
    });
  });

  it('applies the period boundary on slot_at inclusively', () => {
    const inside = compute([post({ slotAt: '2026-09-24T12:00:00.000Z' })]);
    const outside = compute([post({ slotAt: '2026-09-24T11:59:59.000Z' })]);
    expect(inside.total).toBe(1);
    expect(outside.total).toBe(0);
    const weekInside = compute([post({ slotAt: '2026-10-15T12:00:00.000Z' })], { period: '7d' });
    const weekOutside = compute([post({ slotAt: '2026-10-15T11:59:59.000Z' })], { period: '7d' });
    expect(weekInside.total).toBe(1);
    expect(weekOutside.total).toBe(0);
  });

  it('keeps networks separate for the same category', () => {
    const result = compute([
      post({
        outcomes: [
          outcome({ provider: 'youtube', code: 'token_expired' }),
          outcome({ provider: 'instagram', accountId: 'ig', code: 'token_expired' }),
        ],
      }),
    ]);
    expect(result.bars).toHaveLength(2);
    expect(result.bars.every((bar) => bar.category === 'auth')).toBe(true);
  });

  it('enforces the requested persona filter and includes every persona without one', () => {
    const posts = [
      post({ id: 'own', personaId: PERSONA }),
      post({ id: 'other', personaId: OTHER_PERSONA }),
      post({ id: 'none', personaId: null }),
    ];
    expect(compute(posts, { personaId: PERSONA }).total).toBe(1);
    expect(compute(posts, { personaId: '^@none' }).total).toBe(1);
    expect(compute(posts).total).toBe(3);
  });

  it('enforces provider and account filters per outcome', () => {
    const posts = [post({
      outcomes: [
        outcome({ provider: 'youtube', accountId: 'yt-1', code: 'token_expired' }),
        outcome({ provider: 'instagram', accountId: 'ig-1', code: 'token_expired' }),
      ],
    })];
    expect(compute(posts, { provider: 'instagram' }).bars[0]?.provider).toBe('instagram');
    expect(compute(posts, { accountId: 'yt-1' }).bars[0]?.provider).toBe('youtube');
    expect(compute(posts, { provider: 'bluesky' }).total).toBe(0);
  });

  it('never carries raw error text into the bars', () => {
    const result = compute([
      post({ outcomes: [outcome({ error: 'backend secret boom token=abc', notice: 'raw notice' })] }),
    ]);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('backend secret boom');
    expect(serialized).not.toContain('raw notice');
    expect(serialized).not.toContain('token=abc');
  });
});

function fakeClient(tables: Record<string, { data: unknown; error: unknown }>) {
  const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'gte', 'in', 'order', 'is', 'or', 'contains']) {
      builder[method] = vi.fn((...args: unknown[]) => { calls.push({ table, method, args }); return builder; });
    }
    builder.range = vi.fn(async (...args: unknown[]) => {
      calls.push({ table, method: 'range', args });
      const result = tables[table] ?? { data: [], error: null };
      const [from, to] = args as [number, number];
      const data = Array.isArray(result.data)
        ? result.data.slice(from, Math.min(to + 1, from + SERVER_ROW_CAP))
        : result.data;
      return { data, error: result.error };
    });
    return builder;
  });
  return { client: { from } as unknown as SupabaseClient, calls, from };
}

describe('fetchPublishFailures', () => {
  function postRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: 'post-1',
      persona_id: PERSONA,
      status: 'failed',
      slot_at: RECENT,
      publish_outcomes: [outcome()],
      ...overrides,
    };
  }

  it('reads the failed outcomes of failed and published posts for the user since the cutoff, in two reads', async () => {
    const { client, calls, from } = fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
    });
    const result = await fetchPublishFailures(client, 'user-1', query(), NOW);
    expect(from.mock.calls).toEqual([['scheduled_posts'], ['scheduled_posts']]);
    expect(calls.filter((call) => call.method === 'contains').map((call) => call.args)).toEqual([
      ['publish_outcomes', '[{"status":"failed"}]'],
      ['publish_outcomes', '[{"status":"failed"}]'],
    ]);
    expect(calls).toContainEqual({ table: 'scheduled_posts', method: 'eq', args: ['user_id', 'user-1'] });
    expect(calls).toContainEqual({ table: 'scheduled_posts', method: 'eq', args: ['status', 'failed'] });
    expect(calls).toContainEqual({ table: 'scheduled_posts', method: 'eq', args: ['status', 'published'] });
    expect(calls).toContainEqual({ table: 'scheduled_posts', method: 'gte', args: ['slot_at', '2026-09-24T12:00:00.000Z'] });
    const postRanges = calls.filter((call) => call.table === 'scheduled_posts' && call.method === 'range');
    expect(postRanges).toEqual([
      { table: 'scheduled_posts', method: 'range', args: [0, 999] },
      { table: 'scheduled_posts', method: 'range', args: [0, 999] },
    ]);
    expect(result.total).toBe(1);
    expect(result.bars[0]).toEqual({ provider: 'youtube', category: 'auth', count: 1, cumulativePct: 100 });
  });

  it('applies a requested persona filter in SQL before the posts cap', async () => {
    const { client, calls, from } = fakeClient({
      scheduled_posts_by_persona: { data: [postRecord()], error: null },
    });
    const result = await fetchPublishFailures(client, 'user-1', query({ personaId: PERSONA }), NOW);
    expect(from.mock.calls).toEqual([['scheduled_posts_by_persona'], ['scheduled_posts_by_persona']]);
    expect(calls).toContainEqual({ table: 'scheduled_posts_by_persona', method: 'in', args: ['persona_id', [PERSONA]] });
    const scopeIndex = calls.findIndex((call) => call.method === 'in' && call.args[0] === 'persona_id');
    const limitIndex = calls.findIndex((call) => call.method === 'range');
    expect(scopeIndex).toBeGreaterThanOrEqual(0);
    expect(limitIndex).toBeGreaterThan(scopeIndex);
    expect(result.total).toBe(1);
  });

  it('marks truncated when a status population hits the per-status cap', async () => {
    const many = Array.from({ length: 5001 }, (_, index) => postRecord({ id: `post-${index}` }));
    const { client } = fakeClient({
      scheduled_posts: { data: many, error: null },
    });
    const result = await fetchPublishFailures(client, 'user-1', query(), NOW);
    expect(result.truncated).toBe(true);
    expect(result.total).toBe(5000);
  });

  it('counts every failure of an account with more schedules and posts than one read returns', async () => {
    const TOTAL = SERVER_ROW_CAP + 500;
    const personaAt = (index: number) => [PERSONA, OTHER_PERSONA, null][index % 3];
    const failsAt = (index: number) => index < 30;
    const client = postsTableFake({
      schedules: Array.from({ length: TOTAL }, (_, index) => ({ id: `s${index}`, user_id: 'user-1', persona_id: personaAt(index) })),
      posts: Array.from({ length: TOTAL }, (_, index) => ({
        id: `post-${index}`, user_id: 'user-1', schedule_id: `s${index}`, status: 'published',
        slot_at: new Date(NOW.getTime() - (TOTAL - index) * 60_000).toISOString(),
        publish_outcomes: [failsAt(index) ? outcome() : { ...outcome(), status: 'published' }],
      })),
    }) as unknown as SupabaseClient;
    const scenarios: Array<{ query: PublishFailuresQuery; total: number }> = [
      { query: query(), total: 30 },
      { query: query({ personaId: PERSONA }), total: 10 },
      { query: query({ personaId: '^@none' }), total: 10 },
    ];
    for (const scenario of scenarios) {
      const result = await fetchPublishFailures(client, 'user-1', scenario.query, NOW);
      expect(result).toMatchObject({ total: scenario.total, truncated: false });
    }
  });

  it('includes failures from every persona when no persona filter is requested', async () => {
    const { client } = fakeClient({
      scheduled_posts: { data: [postRecord({ persona_id: OTHER_PERSONA })], error: null },
    });
    const result = await fetchPublishFailures(client, 'user-1', query(), NOW);
    expect(result.total).toBe(1);
  });

  it('counts failures past the 1000-row server cap instead of truncating silently', async () => {
    const TOTAL = SERVER_ROW_CAP + 500;
    const client = postsTableFake({
      schedules: Array.from({ length: TOTAL }, (_, index) => ({ id: `s${index}`, user_id: 'user-1', persona_id: PERSONA })),
      posts: Array.from({ length: TOTAL }, (_, index) => ({
        id: `post-${index}`, user_id: 'user-1', schedule_id: `s${index}`, status: 'failed',
        slot_at: new Date(NOW.getTime() - (TOTAL - index) * 60_000).toISOString(),
        publish_outcomes: [outcome()],
      })),
    }) as unknown as SupabaseClient;
    const result = await fetchPublishFailures(client, 'user-1', query(), NOW);
    expect(result).toMatchObject({ total: TOTAL, truncated: false });
  });

  it('throws when the posts lookup fails', async () => {
    const { client } = fakeClient({
      scheduled_posts: { data: null, error: { message: 'boom' } },
    });
    await expect(fetchPublishFailures(client, 'user-1', query(), NOW)).rejects.toThrow('boom');
  });

  function deferredClient() {
    const deferred = () => {
      let resolve: (value: { data: unknown; error: unknown }) => void = () => undefined;
      const promise = new Promise<{ data: unknown; error: unknown }>((settle) => { resolve = settle; });
      return { promise, resolve };
    };
    const pending = { failed: deferred(), published: deferred() };
    const started: string[] = [];
    const from = vi.fn((_table: string) => {
      let status: 'failed' | 'published' = 'failed';
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'gte', 'order', 'contains']) builder[method] = () => builder;
      builder.eq = (column: string, value: string) => {
        if (column === 'status') status = value === 'published' ? 'published' : 'failed';
        return builder;
      };
      builder.range = () => {
        started.push(status);
        return pending[status].promise;
      };
      return builder;
    });
    return { client: { from } as unknown as SupabaseClient, pending, started, from };
  }

  it('overlaps the failed and published queries and merges failed first', async () => {
    const { client, pending, started, from } = deferredClient();
    const pareto = fetchPublishFailures(client, 'user-1', query(), NOW);
    await vi.waitFor(() => expect(started).toEqual(['failed', 'published']));
    pending.published.resolve({
      data: [
        postRecord({ id: 'shared', status: 'published', publish_outcomes: [] }),
        postRecord({ id: 'post-2', status: 'published' }),
      ],
      error: null,
    });
    await pending.published.promise;
    pending.failed.resolve({ data: [postRecord({ id: 'shared' })], error: null });
    const result = await pareto;
    expect(from).toHaveBeenCalledTimes(2);
    expect(result.total).toBe(2);
  });

  it('surfaces the failed-status error even when the published query fails sooner', async () => {
    const { client, pending, started } = deferredClient();
    const rejection = expect(fetchPublishFailures(client, 'user-1', query(), NOW)).rejects.toThrow(
      'publish failures lookup failed: failed boom',
    );
    await vi.waitFor(() => expect(started).toEqual(['failed', 'published']));
    pending.published.resolve({ data: null, error: { message: 'published boom' } });
    await pending.published.promise;
    pending.failed.resolve({ data: null, error: { message: 'failed boom' } });
    await rejection;
  });
});
