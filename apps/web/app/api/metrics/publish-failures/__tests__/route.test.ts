import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn(async () => null),
  RATE_LIMITS: { metrics: { name: 'metrics', limit: 60, windowMs: 60_000 } },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api-error-reporting', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-error-reporting')>();
  return { ...actual, withApiErrorReporting: (_route: string, handler: unknown) => handler };
});

import { GET } from '../route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { PublishFailuresResponseSchema } from '@/lib/contracts/metrics';

const SESSION_USER = 'user-1';
const PERSONA = '11111111-2222-4333-8444-555555555555';
const OTHER_PERSONA = '22222222-3333-4444-5555-666666666666';
const SECRET_TEXT = 'raw provider boom secret-token-123';

function fakeClient(tables: Record<string, { data: unknown; error: unknown }>) {
  const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'gte', 'in', 'order', 'is', 'or']) {
      builder[method] = vi.fn((...args: unknown[]) => { calls.push({ table, method, args }); return builder; });
    }
    builder.limit = vi.fn(async (...args: unknown[]) => {
      calls.push({ table, method: 'limit', args });
      return tables[table] ?? { data: [], error: null };
    });
    return builder;
  });
  vi.mocked(createSupabaseServiceClient).mockReturnValue({ from } as never);
  return { calls, from };
}

function postRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  return {
    id: 'post-1',
    schedule_id: 'sched-1',
    status: 'failed',
    slot_at: recent,
    publish_outcomes: [
      { provider: 'youtube', accountId: 'yt-1', status: 'failed', code: 'token_expired', error: SECRET_TEXT },
    ],
    ...overrides,
  };
}

function get(query: string): Promise<Response> {
  return GET(new Request(`http://localhost:3434/api/metrics/publish-failures${query}`));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: SESSION_USER }, error: null } as never);
});

describe('GET /api/metrics/publish-failures', () => {
  it('returns aggregated bars without any raw error text', async () => {
    fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
    });
    const response = await get('?period=28d');
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(PublishFailuresResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      success: true,
      period: '28d',
      total: 1,
      bars: [{ provider: 'youtube', category: 'auth', count: 1, cumulativePct: 100 }],
    });
    expect(JSON.stringify(body)).not.toContain(SECRET_TEXT);
    expect(JSON.stringify(body)).not.toContain('secret-token-123');
  });

  it('defaults the period to 28d when omitted', async () => {
    fakeClient({ scheduled_posts: { data: [], error: null } });
    const response = await get('');
    expect(response.status).toBe(200);
    const body = (await response.json()) as { period: string };
    expect(body.period).toBe('28d');
  });

  it.each([
    ['an invalid period', '?period=3d'],
    ['unknown parameters', '?period=7d&bogus=1'],
    ['an unknown provider filter', '?period=7d&provider=nope'],
  ])('rejects %s', async (_label, queryString) => {
    fakeClient({ scheduled_posts: { data: [], error: null } });
    const response = await get(queryString);
    expect(response.status).toBe(400);
  });

  it('honours the network filter', async () => {
    fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
    });
    const response = await get('?period=7d&provider=instagram');
    const body = (await response.json()) as { total: number; bars: unknown[] };
    expect(response.status).toBe(200);
    expect(body.total).toBe(0);
    expect(body.bars).toEqual([]);
  });

  it('honours the persona filter', async () => {
    fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
    });
    const own = await get(`?period=28d&persona=${PERSONA}`);
    expect(own.status).toBe(200);
    expect(((await own.json()) as { total: number }).total).toBe(1);
    const other = await get(`?period=28d&persona=${OTHER_PERSONA}`);
    expect(((await other.json()) as { total: number }).total).toBe(0);
  });

  it('rejects unauthenticated requests', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: new Response('Unauthorized', { status: 401 }),
    } as never);
    const { from } = fakeClient({ scheduled_posts: { data: [], error: null } });
    const response = await get('?period=28d');
    expect(response.status).toBe(401);
    expect(from).not.toHaveBeenCalled();
  });

  it('hides other personas failures from a persona-scoped api key', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: SESSION_USER, isApiKey: true, personaIds: [PERSONA] },
      error: null,
    } as never);
    fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: OTHER_PERSONA }], error: null },
    });
    const response = await get('?period=28d');
    const body = (await response.json()) as { total: number };
    expect(response.status).toBe(200);
    expect(body.total).toBe(0);
  });

  it('still returns the totals for a null-scope api key', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: SESSION_USER, isApiKey: true, personaIds: null },
      error: null,
    } as never);
    fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: OTHER_PERSONA }], error: null },
    });
    const response = await get('?period=28d');
    const body = (await response.json()) as { total: number };
    expect(body.total).toBe(1);
  });
});
