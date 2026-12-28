import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ marker: 'service' })) }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn(async () => null),
  RATE_LIMITS: { personaSeries: { name: 'persona-series', limit: 30, windowMs: 60_000 } },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/metrics/persona-series-fetch', () => ({ fetchPersonaSeries: vi.fn() }));

import { GET } from '../route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit } from '@/lib/rate-limit';
import { fetchPersonaSeries } from '@/lib/metrics/persona-series-fetch';
import { PersonaSeriesResponseSchema } from '@/lib/contracts/persona-series';

const PERSONA = '11111111-2222-4333-8444-555555555555';

const RESULT = {
  days: ['2026-12-10'],
  networks: [{ provider: 'youtube', views: [159], interactions: [64], dataThrough: '2026-12-26' }],
  posts: [{
    postId: 'post-1', provider: 'youtube', externalId: 'abc123',
    publishedAt: '2026-11-01T10:00:00.000Z', title: 'Old video', views: 159,
  }],
  whop: { connected: true, days: ['2026-12-10'], sales: [1], totalSales: 1, revenue: [{ currency: 'usd', gross: '29.00' }] },
};

function get(query = ''): Promise<Response> {
  return GET(new Request(`http://localhost:3434/api/metrics/persona-series${query}`));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(applyRateLimit).mockResolvedValue(null as never);
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: 'user-1', accessToken: 't' }, error: null } as never);
  vi.mocked(fetchPersonaSeries).mockResolvedValue(RESULT as never);
});

describe('GET /api/metrics/persona-series', () => {
  it('returns the persona series in the contract shape', async () => {
    const response = await get(`?persona=${PERSONA}&period=7d`);
    expect(response.status).toBe(200);
    expect(applyRateLimit).toHaveBeenCalledWith(
      expect.anything(),
      { name: 'persona-series', limit: 30, windowMs: 60_000 },
      'user-1',
    );
    const body = await response.json();
    expect(PersonaSeriesResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ success: true, period: '7d', whop: { totalSales: 1 } });
    expect(fetchPersonaSeries).toHaveBeenCalledWith(
      { marker: 'service' }, 'user-1', { personaId: PERSONA, period: '7d' },
    );
  });

  it('takes a range of chosen dates', async () => {
    const response = await get(`?persona=${PERSONA}&period=custom&from=2026-12-01&to=2026-12-20`);
    expect(response.status).toBe(200);
    expect(vi.mocked(fetchPersonaSeries).mock.calls[0]?.[2]).toEqual({
      personaId: PERSONA, period: 'custom', from: '2026-12-01', to: '2026-12-20',
    });
  });

  it.each([
    ['period=24h', 'period'],
    ['period=custom&to=2026-12-20', 'from'],
    ['period=custom&from=2026-02-30&to=2026-03-02', 'from'],
    ['period=custom&from=2026-12-20', 'to'],
    ['period=custom&from=2026-12-20&to=2026-12-01', 'to'],
    ['period=custom&from=2026-09-01&to=2026-12-20', 'to'],
    ['period=custom&from=2026-12-01&from=2026-12-02&to=2026-12-20', 'from'],
    ['period=custom&from=2026-12-01&to=', 'to'],
    ['period=7d&from=2026-12-01', 'from'],
    ['period=7d&to=2026-12-01', 'to'],
  ])('answers 400 naming the field for %s', async (query, field) => {
    const response = await get(`?persona=${PERSONA}&${query}`);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ field });
    expect(fetchPersonaSeries).not.toHaveBeenCalled();
  });

  it('answers 400 for an invalid query and reads nothing', async () => {
    const response = await get('?period=7d');
    expect(response.status).toBe(400);
    expect(fetchPersonaSeries).not.toHaveBeenCalled();
  });

  it('answers 429 when the rate limit trips and reads nothing', async () => {
    const { NextResponse } = await import('next/server');
    vi.mocked(applyRateLimit).mockResolvedValue(
      NextResponse.json({ success: false }, { status: 429 }) as never,
    );
    const response = await get(`?persona=${PERSONA}&period=7d`);
    expect(response.status).toBe(429);
    expect(fetchPersonaSeries).not.toHaveBeenCalled();
  });

  it('answers 500 when the series read fails', async () => {
    vi.mocked(fetchPersonaSeries).mockRejectedValue(new Error('db down'));
    const response = await get(`?persona=${PERSONA}&period=7d`);
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.success).toBe(false);
  });

  it('answers 401 without a session and reads nothing', async () => {
    const { NextResponse } = await import('next/server');
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    } as never);
    const response = await get(`?persona=${PERSONA}&period=7d`);
    expect(response.status).toBe(401);
    expect(fetchPersonaSeries).not.toHaveBeenCalled();
  });
});
