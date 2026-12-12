import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ marker: 'service' })) }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn(async () => null),
  RATE_LIMITS: { metrics: { name: 'metrics', limit: 60, windowMs: 60_000 } },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/metrics/last-24h-fetch', () => ({ fetchLast24h: vi.fn() }));

import { GET } from '../route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit } from '@/lib/rate-limit';
import { logger } from '@/lib/logger';
import { fetchLast24h } from '@/lib/metrics/last-24h-fetch';
import { METRICS_NONE } from '@/lib/metrics/metrics-query';
import { Last24hResponseSchema } from '@/lib/contracts/metrics';

const PERSONA = '11111111-2222-4333-8444-555555555555';

const RESULT = {
  rows: [{
    postId: 'post-1', personaId: PERSONA, provider: 'youtube', accountId: 'yt', externalId: 'abc123',
    publishedAt: '2026-12-01T10:00:00.000Z', views: 300, likes: 4, comments: 2, saves: null,
    baseline: 'reading' as const, collectedAt: '2026-12-10T00:00:00.000Z', baselineCollectedAt: '2026-12-09T00:00:00.000Z',
  }],
  totals: { views: 300, engagement: 6, videos: 1, measurements: 1 },
  skipped: { noBaseline: 0, stale: 0 },
  counterResets: 0,
  truncated: false,
  asOf: '2026-12-10T00:00:00.000Z',
};

function get(query = ''): Promise<Response> {
  return GET(new Request(`http://localhost:3434/api/metrics/last-24h${query}`));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: 'user-1', accessToken: 't' }, error: null } as never);
  vi.mocked(fetchLast24h).mockResolvedValue(RESULT as never);
});

describe('GET /api/metrics/last-24h', () => {
  it('returns the latest YouTube Analytics day in the contract shape', async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(applyRateLimit).toHaveBeenCalled();
    const body = await response.json();
    expect(Last24hResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ success: true, totals: { views: 300, engagement: 6 } });
    expect(fetchLast24h).toHaveBeenCalledWith(
      { marker: 'service' }, 'user-1',
      expect.objectContaining({ personaId: null, provider: null, accountId: null }),
      { personaIds: null },
    );
  });

  it('answers 401 without a session and reads nothing', async () => {
    const { NextResponse } = await import('next/server');
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null, error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    } as never);
    const response = await get();
    expect(response.status).toBe(401);
    expect(fetchLast24h).not.toHaveBeenCalled();
  });

  it('answers the rate limiter response before reading anything', async () => {
    const { NextResponse } = await import('next/server');
    vi.mocked(applyRateLimit).mockResolvedValueOnce(NextResponse.json({ error: 'slow down' }, { status: 429 }) as never);
    const response = await get();
    expect(response.status).toBe(429);
    expect(fetchLast24h).not.toHaveBeenCalled();
  });

  it.each([
    ['?window=24h', 'Unknown parameter: window.'],
    ['?angle=myth', 'Unknown parameter: angle.'],
    ['?persona=not-a-uuid', `persona must be a uuid or ${METRICS_NONE}.`],
    ['?provider=tiktok', 'Unknown provider.'],
    ['?account=a&account=b', 'Duplicate account parameter.'],
  ])('answers 400 for %s without reading', async (query, message) => {
    const response = await get(query);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe(message);
    expect(fetchLast24h).not.toHaveBeenCalled();
  });

  it('passes the persona, account and provider filters through', async () => {
    await get(`?persona=${PERSONA}&account=yt&provider=youtube`);
    expect(fetchLast24h).toHaveBeenCalledWith(
      expect.anything(), 'user-1',
      expect.objectContaining({ personaId: PERSONA, accountId: 'yt', provider: 'youtube' }),
      { personaIds: null },
    );
  });

  it('limits a persona-scoped API key to its uuid personas', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'user-1', isApiKey: true, personaIds: [PERSONA, 'not-a-uuid'] }, error: null,
    } as never);
    await get();
    expect(fetchLast24h).toHaveBeenCalledWith(expect.anything(), 'user-1', expect.anything(), { personaIds: [PERSONA] });
  });

  it('answers 500 and logs when the read fails', async () => {
    vi.mocked(fetchLast24h).mockRejectedValueOnce(new Error('db down'));
    const response = await get();
    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe('Failed to load metrics.');
    expect(logger.error).toHaveBeenCalledWith('[api/metrics/last-24h] query failed', expect.any(Error));
  });
});
