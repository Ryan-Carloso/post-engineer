import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn(async () => null),
  RATE_LIMITS: { metrics: { name: 'metrics', limit: 60, windowMs: 60_000 } },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/metrics/live-counts-store', () => ({ liveCountsFor: vi.fn(async () => []) }));

import { GET } from '../route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit } from '@/lib/rate-limit';
import { logger } from '@/lib/logger';
import { liveCountsFor } from '@/lib/metrics/live-counts-store';
import { METRICS_NONE, METRICS_ROW_LIMIT } from '@/lib/metrics/metrics-query';
import { MetricsResponseSchema } from '@/lib/contracts/metrics';

const PERSONA = '11111111-2222-4333-8444-555555555555';

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    post_id: 'post-1', persona_id: PERSONA, provider: 'youtube', account_id: 'yt', external_id: 'v1',
    views: 10, likes: 2, comments: 1, saves: null, collected_at: '2026-10-21T12:00:00Z', age_seconds: 260_000,
    analytics_status: null, analytics_views: null, engaged_views: null, average_view_duration_seconds: null,
    average_view_percentage: null, content_type: null, analytics_end_date: null,
    ...overrides,
  };
}

type TableResult = { data: unknown; error: unknown };
type Tables = Record<string, TableResult | TableResult[]>;
type RpcResult = { data: unknown; error: unknown };

function mockQuery(
  result: TableResult,
  tables?: Tables,
  mainGate?: Promise<TableResult>,
  rpcResult: RpcResult = { data: null, error: null },
) {
  const calls: Array<[string, ...unknown[]]> = [];
  const invocations: Array<{ table: string; calls: Array<[string, ...unknown[]]> }> = [];
  const tableIndex = new Map<string, number>();
  const from = vi.fn((table: string) => {
    const invocationCalls: Array<[string, ...unknown[]]> = [];
    invocations.push({ table, calls: invocationCalls });
    const record = (method: string, args: unknown[]) => {
      calls.push([method, ...args]);
      invocationCalls.push([method, ...args]);
    };
    const tableBuilder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'is', 'in', 'or', 'order', 'gte']) {
      tableBuilder[method] = vi.fn((...args: unknown[]) => { record(method, args); return tableBuilder; });
    }
    tableBuilder.limit = vi.fn(async (...args: unknown[]) => {
      record('limit', args);
      if (table === 'post_metrics' && mainGate !== undefined) return mainGate;
      const configured = tables?.[table];
      if (Array.isArray(configured)) {
        const index = tableIndex.get(table) ?? 0;
        tableIndex.set(table, index + 1);
        return configured[Math.min(index, configured.length - 1)] ?? result;
      }
      return configured ?? result;
    });
    return tableBuilder;
  });
  const rpc = vi.fn(async () => rpcResult);
  vi.mocked(createSupabaseServiceClient).mockReturnValue({ from, rpc } as never);
  return { calls, from, invocations, rpc };
}

function parent(id: string, publishedAt: string): Record<string, unknown> {
  return { id, user_id: 'user-1', published_at: publishedAt };
}

function get(query: string): Promise<Response> {
  return GET(new Request(`http://localhost:3434/api/metrics${query}`));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: 'user-1', accessToken: 't' }, error: null } as never);
});

describe('GET /api/metrics', () => {
  it('returns the caller rows for the window, filtered by user_id', async () => {
    const publishedAt = new Date(Date.now() - 80 * 60 * 60 * 1000).toISOString();
    const { calls, from, invocations } = mockQuery(
      { data: [row()], error: null },
      {
        scheduled_posts: [
          { data: [parent('post-1', publishedAt)], error: null },
        ],
      },
    );
    const response = await get('?window=3d');

    expect(response.status).toBe(200);
    expect(from).toHaveBeenCalledWith('post_metrics');
    const metricsRead = invocations.find((inv) => inv.table === 'post_metrics');
    expect(metricsRead?.calls.filter((call) => call[0] === 'eq')).toEqual([
      ['eq', 'user_id', 'user-1'],
      ['eq', 'metrics_window', '3d'],
    ]);
    expect(metricsRead?.calls.some((call) => call[0] === 'is' || call[0] === 'or')).toBe(false);
    expect(calls).toContainEqual(['limit', METRICS_ROW_LIMIT + 1]);
    expect(applyRateLimit).toHaveBeenCalled();
    const body = await response.json();
    expect(body).toEqual({
      success: true,
      truncated: false,
      coverage: [],
      coverageByNetwork: [],
      coverageTruncated: false,
      asOf: '2026-10-21T12:00:00Z',
      live: [],
      rows: [{
        postId: 'post-1', personaId: PERSONA, provider: 'youtube', accountId: 'yt', externalId: 'v1',
        publishedAt, views: 10, likes: 2, comments: 1, saves: null, collectedAt: '2026-10-21T12:00:00Z',
        analyticsViews: null, engagedViews: null, stayedToWatchPct: null, averageViewDurationSeconds: null,
        averageViewPercentage: null, contentType: null, analyticsStatus: null, provisional: false, ageHours: 72.2,
      }],
    });
    expect(MetricsResponseSchema.safeParse(body).success).toBe(true);
    const publishDateRead = invocations.find(
      (inv) => inv.table === 'scheduled_posts' && inv.calls.some((call) => call[0] === 'select' && call[1] === 'id, published_at'),
    );
    expect(publishDateRead).toBeDefined();
    expect(publishDateRead?.calls).toContainEqual(['select', 'id, published_at']);
    expect(publishDateRead?.calls).toContainEqual(['eq', 'user_id', 'user-1']);
    expect(publishDateRead?.calls).toContainEqual(['in', 'id', ['post-1']]);
    expect(publishDateRead?.calls).toContainEqual(['limit', METRICS_ROW_LIMIT]);
  });

  it('reads the publish dates of a full page in batches that fit in a request URL', async () => {
    const publishedAt = new Date(Date.now() - 80 * 60 * 60 * 1000).toISOString();
    const ids = Array.from({ length: METRICS_ROW_LIMIT }, (_, index) => `post-${index}`);
    const { invocations } = mockQuery(
      { data: ids.map((id) => row({ post_id: id })), error: null },
      { scheduled_posts: { data: ids.map((id) => parent(id, publishedAt)), error: null } },
    );
    const response = await get('?window=3d');
    expect(response.status).toBe(200);
    expect((await response.json()).rows).toHaveLength(METRICS_ROW_LIMIT);
    const batches = invocations
      .flatMap((inv) => inv.calls)
      .filter((call) => call[0] === 'in' && call[1] === 'id')
      .map((call) => call[2] as string[]);
    expect(Math.max(...batches.map((batch) => batch.length))).toBeLessThanOrEqual(200);
    expect(batches.flat()).toEqual(ids);
  });

  it('fails as a whole when one batch of publish dates fails', async () => {
    const ids = Array.from({ length: METRICS_ROW_LIMIT }, (_, index) => `post-${index}`);
    mockQuery(
      { data: ids.map((id) => row({ post_id: id })), error: null },
      { scheduled_posts: [{ data: [], error: null }, { data: null, error: { message: 'boom' } }] },
    );
    const response = await get('?window=3d');
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith('[api/metrics] publish-date lookup failed', { message: 'boom' });
  });

  it('starts live counts while the main metrics query is still pending', async () => {
    const publishedAt = new Date(Date.now() - 80 * 60 * 60 * 1000).toISOString();
    let releaseGate!: (value: TableResult) => void;
    const gate = new Promise<TableResult>((resolve) => {
      releaseGate = resolve;
    });
    mockQuery(
      { data: [row()], error: null },
      {
        scheduled_posts: [
          { data: [parent('post-1', publishedAt)], error: null },
        ],
      },
      gate,
    );

    const pending = get('?window=3d');
    await vi.waitFor(() => {
      expect(liveCountsFor).toHaveBeenCalled();
    });
    releaseGate({ data: [row()], error: null });
    const response = await pending;
    expect(response.status).toBe(200);
  });

  it('filters rows, coverage and live counts by the named post before any cap', async () => {
    const postId = '22222222-3333-4444-8555-666666666666';
    const { calls, rpc } = mockQuery({ data: [], error: null });
    const response = await get(`?window=28d&post=${postId}`);
    expect(response.status).toBe(200);
    expect(calls).toContainEqual(['eq', 'post_id', postId]);
    expect(rpc).toHaveBeenCalledWith('get_metrics_coverage', expect.objectContaining({ p_post_id: postId }));
    expect(liveCountsFor).toHaveBeenCalledWith(
      expect.anything(), 'user-1', { personaId: null, personaIds: null, postId }, { provider: null, accountId: null },
    );
  });

  it('rejects a post filter that is not a uuid', async () => {
    mockQuery({ data: [], error: null });
    const response = await get('?window=3d&post=post-1');
    expect(response.status).toBe(400);
  });

  it('adds the live counts for the same persona, network and account filters', async () => {
    const live = [{
      postId: 'post-1', personaId: PERSONA, provider: 'youtube', accountId: 'yt', externalId: 'v1',
      publishedAt: '2026-10-18T12:00:00.000Z', views: 99, likes: 2, comments: 1, saves: null,
      fetchedAt: '2026-10-21T12:00:00.000Z', viewsPerDay: 33,
    }];
    vi.mocked(liveCountsFor).mockResolvedValueOnce(live as never);
    mockQuery({ data: [], error: null });
    const body = await (await get(`?window=7d&persona=${PERSONA}&provider=youtube&account=yt`)).json();
    expect(body.live).toEqual(live);
    expect(MetricsResponseSchema.safeParse(body).success).toBe(true);
    expect(liveCountsFor).toHaveBeenCalledWith(
      expect.anything(), 'user-1', { personaId: PERSONA, personaIds: null }, { provider: 'youtube', accountId: 'yt' },
    );
  });

  it('still reads old 24h snapshots as history, with no coverage', async () => {
    const { calls } = mockQuery({ data: [], error: null });
    const response = await get('?window=24h');
    expect(response.status).toBe(200);
    expect(calls).toContainEqual(['eq', 'metrics_window', '24h']);
    expect((await response.json()).coverage).toEqual([]);
  });

  it('maps the YouTube Analytics columns, derives stayed-to-watch and the provisional flag', async () => {
    const publishedAt = new Date(Date.now() - 80 * 60 * 60 * 1000).toISOString();
    const { calls } = mockQuery(
      {
        data: [
          row({
            analytics_status: 'ok', analytics_views: 1000, engaged_views: 641, average_view_duration_seconds: '21.4',
            average_view_percentage: 78.2, content_type: 'SHORTS', analytics_end_date: '2026-10-21',
          }),
          row({
            post_id: 'post-2', analytics_status: 'ok', analytics_views: 0, engaged_views: 0,
            analytics_end_date: '2026-10-18', collected_at: '2026-10-21T12:00:00Z',
          }),
          row({ post_id: 'post-3', analytics_status: 'scope_missing' }),
          row({ post_id: 'post-4', analytics_status: 'garbage' }),
        ],
        error: null,
      },
      {
        scheduled_posts: [
          { data: ['post-1', 'post-2', 'post-3', 'post-4'].map((id) => parent(id, publishedAt)), error: null },
        ],
      },
    );
    const response = await get('?window=28d');
    expect(calls).toContainEqual(['eq', 'metrics_window', '28d']);
    const selected = calls.find(([method]) => method === 'select')?.[1];
    expect(typeof selected === 'string' ? selected : '').toContain('engaged_views, average_view_duration_seconds');
    const body: unknown = await response.json();
    const rows = typeof body === 'object' && body !== null && 'rows' in body && Array.isArray(body.rows) ? body.rows : [];
    expect(rows[0]).toMatchObject({
      publishedAt, analyticsViews: 1000, engagedViews: 641, stayedToWatchPct: 64.1, averageViewDurationSeconds: 21.4,
      averageViewPercentage: 78.2, contentType: 'SHORTS', analyticsStatus: 'ok', provisional: true,
    });
    expect(rows[1]).toMatchObject({ stayedToWatchPct: null, provisional: false });
    expect(rows[2]).toMatchObject({ analyticsStatus: 'scope_missing', engagedViews: null, stayedToWatchPct: null });
    expect(rows[3]).toMatchObject({ analyticsStatus: null });
  });

  it('applies every filter, with the none sentinel mapping to null', async () => {
    const { calls } = mockQuery({ data: [], error: null });
    await get(`?window=7d&persona=${PERSONA}&account=yt&provider=youtube`);
    expect(calls).toContainEqual(['eq', 'persona_id', PERSONA]);
    expect(calls).toContainEqual(['eq', 'account_id', 'yt']);
    expect(calls).toContainEqual(['eq', 'provider', 'youtube']);

    const second = mockQuery({ data: [], error: null });
    await get(`?window=7d&persona=${encodeURIComponent(METRICS_NONE)}`);
    expect(second.calls).toContainEqual(['is', 'persona_id', null]);
  });

  it('limits a persona-scoped API key to its personas plus persona-less rows', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'user-1', isApiKey: true, personaIds: [PERSONA] }, error: null,
    } as never);
    const { calls } = mockQuery({ data: [], error: null });
    await get('?window=3d');
    expect(calls).toContainEqual(['or', `persona_id.in.(${PERSONA}),persona_id.is.null`]);

    const other = '22222222-3333-4444-8555-666666666666';
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'user-1', isApiKey: true, personaIds: [PERSONA, other] }, error: null,
    } as never);
    const second = mockQuery({ data: [], error: null });
    await get('?window=3d');
    expect(second.calls).toContainEqual(['or', `persona_id.in.(${PERSONA},${other}),persona_id.is.null`]);
  });

  it('limits a persona-scoped API key with no personas to persona-less rows', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'user-1', isApiKey: true, personaIds: [] }, error: null,
    } as never);
    const { calls } = mockQuery({ data: [], error: null });
    await get('?window=3d');
    expect(calls).toContainEqual(['is', 'persona_id', null]);
  });

  it('limits a persona-scoped API key coverage to its personas plus persona-less posts', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'user-1', isApiKey: true, personaIds: [PERSONA] }, error: null,
    } as never);
    const publishedAt = new Date(Date.now() - 73 * 60 * 60 * 1000).toISOString();
    const youtube = { provider: 'youtube', accountId: 'yt', status: 'published', videoUrl: 'https://youtu.be/v2' };
    mockQuery(
      { data: [], error: null },
      undefined,
      undefined,
      {
        data: {
          posts: [
            { id: 'post-own', persona_id: PERSONA, published_at: publishedAt, outcomes: [youtube] },
            { id: 'post-other', persona_id: 'other-persona', published_at: publishedAt, outcomes: [youtube] },
            { id: 'post-orphan', persona_id: null, published_at: publishedAt, outcomes: [youtube] },
          ],
          done: [],
          rows: [],
          posts_truncated: false,
        },
        error: null,
      },
    );
    const body = await (await get('?window=3d')).json();
    expect(body.coverage.map((item: { postId: string }) => item.postId).sort()).toEqual(['post-own']);
  });

  it('drops malformed stored persona ids before building the scope filter', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'user-1', isApiKey: true, personaIds: ['bad,id)', PERSONA] }, error: null,
    } as never);
    const { calls } = mockQuery({ data: [], error: null });
    await get('?window=3d');
    expect(calls).toContainEqual(['or', `persona_id.in.(${PERSONA}),persona_id.is.null`]);

    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'user-1', isApiKey: true, personaIds: ['bad,id)'] }, error: null,
    } as never);
    const second = mockQuery({ data: [], error: null });
    await get('?window=3d');
    expect(second.calls).toContainEqual(['is', 'persona_id', null]);
  });

  it('returns the rate-limit response before parsing or querying', async () => {
    vi.mocked(applyRateLimit).mockResolvedValueOnce(new Response('slow down', { status: 429 }) as never);
    const { calls } = mockQuery({ data: [], error: null });
    const response = await get('?window=3d');
    expect(response.status).toBe(429);
    expect(calls).toHaveLength(0);
  });

  it('logs a stable template for 400s instead of the caller-controlled detail', async () => {
    mockQuery({ data: [], error: null });
    const response = await get('?window=3d&bogus=1');
    expect(response.status).toBe(400);
    expect(logger.warn).toHaveBeenCalledWith(
      '[GET /api/metrics] 400 Invalid metrics query.',
      expect.objectContaining({ detail: expect.stringContaining('bogus') }),
    );
  });

  it('flags truncation when more rows than the cap exist', async () => {
    const publishedAt = new Date(Date.now() - 80 * 60 * 60 * 1000).toISOString();
    mockQuery(
      { data: Array.from({ length: METRICS_ROW_LIMIT + 1 }, (_, i) => row({ external_id: `v${i}` })), error: null },
      {
        scheduled_posts: [
          { data: [parent('post-1', publishedAt)], error: null },
        ],
      },
    );
    const body = await (await get('?window=3d')).json();
    expect(body.truncated).toBe(true);
    expect(body.rows).toHaveLength(METRICS_ROW_LIMIT);
    expect(body.rows[0]).toMatchObject({ publishedAt });
  });

  it('logs and drops rows with an unknown provider', async () => {
    mockQuery({ data: [row({ provider: 'tiktok' })], error: null });
    const body = await (await get('?window=3d')).json();
    expect(body.rows).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('[api/metrics] skipped row with unknown provider', { provider: 'tiktok' });
  });

  it.each([
    [''],
    ['?window=30d'],
    ['?window=3d&persona=abc'],
    ['?window=3d&provider=tiktok'],
    ['?window=3d&foo=1'],
    ['?window=3d&window=7d'],
    ['?window=3d&account='],
  ])('rejects %s with 400 before querying', async (query) => {
    const { from } = mockQuery({ data: [], error: null });
    const response = await get(query);
    expect(response.status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });

  it('returns a logged 500 on a query error', async () => {
    mockQuery({ data: null, error: { message: 'boom' } });
    const response = await get('?window=3d');
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith('[api/metrics] query failed', { message: 'boom' });
  });

  it('returns coverage for a published video with no snapshot, and asOf as the newest collected_at', async () => {
    const publishedAt = new Date(Date.now() - 73 * 60 * 60 * 1000).toISOString();
    mockQuery(
      { data: [row(), row({ post_id: 'post-2', collected_at: '2026-10-22T08:00:00Z' })], error: null },
      {
        scheduled_posts: [
          { data: [parent('post-1', publishedAt), parent('post-2', publishedAt)], error: null },
        ],
      },
      undefined,
      {
        data: {
          posts: [{
            id: 'post-2', persona_id: PERSONA, published_at: publishedAt,
            outcomes: [{ provider: 'youtube', accountId: 'yt', status: 'published', videoUrl: 'https://youtu.be/v2' }],
          }],
          done: [],
          rows: [
            { post_id: 'post-1', provider: 'youtube', external_id: 'v1' },
            { post_id: 'post-2', provider: 'youtube', external_id: 'v1' },
          ],
          posts_truncated: false,
        },
        error: null,
      },
    );
    const body = await (await get('?window=3d')).json();
    expect(body.asOf).toBe('2026-10-22T08:00:00Z');
    expect(body.coverageTruncated).toBe(false);
    expect(body.coverageByNetwork).toEqual([{
      provider: 'youtube', collected: 0, waiting: 1, missed: 0, noTarget: 0, publishFailed: 0,
    }]);
    expect(body.coverage).toEqual([expect.objectContaining({
      postId: 'post-2', provider: 'youtube', accountId: 'yt', externalId: 'v2',
      reason: 'retrying', personaId: PERSONA, publishedAt,
    })]);
    expect(body.rows).toEqual(
      body.rows.map(() => expect.objectContaining({ publishedAt })),
    );
  });

  it('serves the rows with empty coverage when the coverage read fails', async () => {
    const publishedAt = new Date(Date.now() - 80 * 60 * 60 * 1000).toISOString();
    mockQuery(
      { data: [row()], error: null },
      {
        scheduled_posts: [
          { data: [parent('post-1', publishedAt)], error: null },
        ],
      },
      undefined,
      { data: null, error: { message: 'boom' } },
    );
    const response = await get('?window=3d');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]).toMatchObject({ publishedAt });
    expect(body.coverage).toEqual([]);
    expect(body.coverageByNetwork).toEqual([]);
    expect(body.coverageTruncated).toBe(false);
    expect(logger.error).toHaveBeenCalledWith('[api/metrics] coverage lookup failed', expect.any(Error));
  });

  it('returns the auth error without querying', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null, error: new Response(null, { status: 401 }),
    } as never);
    const { from } = mockQuery({ data: [], error: null });
    const response = await get('?window=3d');
    expect(response.status).toBe(401);
    expect(from).not.toHaveBeenCalled();
  });

  it('exposes no out-of-scope publish date to a persona-scoped API key', async () => {
    const ownPublishedAt = new Date(Date.now() - 80 * 60 * 60 * 1000).toISOString();
    const otherPublishedAt = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'user-1', isApiKey: true, personaIds: [PERSONA] }, error: null,
    } as never);
    const { invocations } = mockQuery(
      { data: [row({ post_id: 'post-own' })], error: null },
      {
        scheduled_posts: [
          { data: [parent('post-own', ownPublishedAt), parent('post-other', otherPublishedAt)], error: null },
        ],
      },
    );
    const response = await get('?window=3d');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]).toMatchObject({ postId: 'post-own', publishedAt: ownPublishedAt });
    expect(body.rows.map((r: { postId: string }) => r.postId)).not.toContain('post-other');
    expect(body.rows.map((r: { publishedAt: string }) => r.publishedAt)).not.toContain(otherPublishedAt);
    const publishDateRead = invocations.find(
      (inv) => inv.table === 'scheduled_posts' && inv.calls.some((call) => call[0] === 'select' && call[1] === 'id, published_at'),
    );
    expect(publishDateRead?.calls).toContainEqual(['in', 'id', ['post-own']]);
    expect(publishDateRead?.calls).toContainEqual(['eq', 'user_id', 'user-1']);
  });

  it('keeps another persona out of coverageByNetwork for a scoped key', async () => {
    const publishedAt = new Date(Date.now() - 73 * 60 * 60 * 1000).toISOString();
    const other = '99999999-8888-4777-8666-555555555555';
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'user-1', isApiKey: true, personaIds: [PERSONA] }, error: null,
    } as never);
    mockQuery(
      { data: [row({ post_id: 'post-own', external_id: 'measured' })], error: null },
      {
        scheduled_posts: [
          { data: [parent('post-own', publishedAt)], error: null },
        ],
      },
      undefined,
      {
        data: {
          posts: [
            {
              id: 'post-own', persona_id: PERSONA, published_at: publishedAt,
              outcomes: [{ provider: 'youtube', accountId: 'yt', status: 'published', videoUrl: 'https://youtu.be/gap-own' }],
            },
            {
              id: 'post-other', persona_id: other, published_at: publishedAt,
              outcomes: [{ provider: 'instagram', accountId: 'ig1', status: 'published', postId: 'ig-other' }],
            },
          ],
          done: [],
          rows: [{ post_id: 'post-own', provider: 'youtube', external_id: 'measured' }],
          posts_truncated: false,
        },
        error: null,
      },
    );
    const body = await (await get('?window=3d')).json();
    expect(body.coverage.map((item: { postId: string }) => item.postId)).toEqual(['post-own']);
    expect(body.coverageByNetwork).toEqual([{
      provider: 'youtube', collected: 0, waiting: 1, missed: 0, noTarget: 0, publishFailed: 0,
    }]);
    expect(JSON.stringify(body.coverageByNetwork)).not.toContain('instagram');
  });

  it('returns a logged 500 when the publish-date lookup fails', async () => {
    mockQuery(
      { data: [row()], error: null },
      { scheduled_posts: [{ data: null, error: { message: 'boom' } }] },
    );
    const response = await get('?window=3d');
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith('[api/metrics] publish-date lookup failed', { message: 'boom' });
    const body = await response.json();
    expect(body.rows).toBeUndefined();
  });

  it('returns a logged 500 when a measured post has no publish date', async () => {
    mockQuery(
      { data: [row(), row({ post_id: 'post-2' })], error: null },
      {
        scheduled_posts: [
          { data: [{ id: 'post-1', user_id: 'user-1', published_at: new Date(Date.now() - 80 * 60 * 60 * 1000).toISOString() }], error: null },
        ],
      },
    );
    const response = await get('?window=3d');
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith('[api/metrics] publish-date lookup failed', expect.any(Error));
    const body = await response.json();
    expect(body.rows).toBeUndefined();
  });

  it('returns a logged 500 when the publish date is null', async () => {
    mockQuery(
      { data: [row()], error: null },
      {
        scheduled_posts: [
          { data: [{ id: 'post-1', user_id: 'user-1', published_at: null }], error: null },
        ],
      },
    );
    const response = await get('?window=3d');
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith('[api/metrics] publish-date lookup failed', expect.any(Error));
  });

  it('starts the coverage read without waiting for the main query', async () => {
    type GateValue = { data: unknown[]; error: null };
    let releaseMain!: (value: GateValue) => void;
    const mainGate = new Promise<GateValue>((resolve) => {
      releaseMain = resolve;
    });
    const from = vi.fn((table: string) => {
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'is', 'in', 'or', 'order', 'gte']) {
        builder[method] = vi.fn(() => builder);
      }
      builder.limit = vi.fn(async () => (table === 'post_metrics' ? mainGate : { data: [], error: null }));
      return builder;
    });
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    vi.mocked(createSupabaseServiceClient).mockReturnValue({ from, rpc } as never);

    const pending = get('?window=3d');
    await vi.waitFor(() => {
      expect(rpc).toHaveBeenCalledWith('get_metrics_coverage', expect.objectContaining({ p_user_id: 'user-1' }));
    }, { timeout: 5000 });
    releaseMain({ data: [], error: null });

    const response = await pending;
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.coverage).toEqual([]);
  });

  it('leaves no unhandled rejection when the main read fails before coverage settles', async () => {
    mockQuery(
      { data: null, error: { message: 'main down' } },
      undefined,
      undefined,
      { data: null, error: { message: 'coverage down' } },
    );
    const leaked = vi.fn();
    process.on('unhandledRejection', leaked);
    try {
      const response = await get('?window=3d');
      expect(response.status).toBe(500);
      expect(logger.error).toHaveBeenCalledWith('[api/metrics] query failed', { message: 'main down' });
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(leaked).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', leaked);
    }
  });
});

