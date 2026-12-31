import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn(async () => null),
  RATE_LIMITS: { retentionCurve: { name: 'retention-curve', limit: 30, windowMs: 60_000 } },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/upload/handlers', () => ({ getAuthenticatedClient: vi.fn() }));
vi.mock('@/lib/youtube', () => ({ getYouTubeVideoInfo: vi.fn() }));
vi.mock('@/lib/youtube-analytics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/youtube-analytics')>();
  return { ...actual, queryRetentionCurve: vi.fn() };
});

vi.mock('@/lib/youtube-user-limits', () => ({
  YOUTUBE_USER_DAILY_LIMITS: { read: 200 },
  takeYouTubeUserCall: vi.fn(),
}));

import { GET } from '../route';
import { __clearRetentionCacheForTests } from '@/lib/metrics/retention-cache';
import { takeYouTubeUserCall } from '@/lib/youtube-user-limits';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit } from '@/lib/rate-limit';
import { getAuthenticatedClient } from '@/lib/upload/handlers';
import { getYouTubeVideoInfo } from '@/lib/youtube';
import { AnalyticsAuthError, queryRetentionCurve } from '@/lib/youtube-analytics';
import { AuthError } from '@/lib/errors';
import { RetentionCurveResponseSchema } from '@/lib/contracts/metrics';

const OWN_VIDEO = { snippet: { channelId: 'UC-own', publishedAt: '2026-10-01T10:00:00Z' } };
const POINTS = [{ ratio: 0.01, audienceWatchRatio: 1, relativeRetentionPerformance: 0.5 }];
const LEAKY_POINTS = [1, 0.95, 0.9, 0.85, 0.72, 0.3, 0.29, 0.28, 0.27, 0.26, 0.25].map((audienceWatchRatio, index) => ({
  ratio: index / 10,
  audienceWatchRatio,
  relativeRetentionPerformance: null,
}));

function mockLookup(result: { data: unknown; error: unknown }) {
  const calls: Array<[string, ...unknown[]]> = [];
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'is', 'or', 'order']) {
    builder[method] = vi.fn((...args: unknown[]) => { calls.push([method, ...args]); return builder; });
  }
  builder.limit = vi.fn(async (...args: unknown[]) => { calls.push(['limit', ...args]); return result; });
  const from = vi.fn(() => builder);
  vi.mocked(createSupabaseServiceClient).mockReturnValue({ from } as never);
  return { calls, from };
}

function get(query: string): Promise<Response> {
  return GET(new Request(`http://localhost:3434/api/metrics/retention-curve${query}`));
}

beforeEach(() => {
  vi.clearAllMocks();
  __clearRetentionCacheForTests();
  vi.mocked(takeYouTubeUserCall).mockResolvedValue({ allowed: true, remaining: 1, retryAfterSeconds: 0 });
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: 'user-1', accessToken: 't' }, error: null } as never);
  vi.mocked(getAuthenticatedClient).mockResolvedValue('client' as never);
  vi.mocked(getYouTubeVideoInfo).mockResolvedValue(OWN_VIDEO);
  vi.mocked(queryRetentionCurve).mockResolvedValue({ kind: 'ok', points: POINTS });
});

describe('GET /api/metrics/retention-curve', () => {
  it('returns the curve of an owned video after both ownership checks', async () => {
    const { calls, from } = mockLookup({ data: [{ post_id: 'p1' }], error: null });
    const response = await get('?account=UC-own&video=vid_1');

    expect(response.status).toBe(200);
    expect(applyRateLimit).toHaveBeenCalled();
    expect(from).toHaveBeenCalledWith('post_metrics');
    expect(calls).toContainEqual(['eq', 'user_id', 'user-1']);
    expect(calls).toContainEqual(['eq', 'provider', 'youtube']);
    expect(calls).toContainEqual(['eq', 'account_id', 'UC-own']);
    expect(calls).toContainEqual(['eq', 'external_id', 'vid_1']);
    expect(getAuthenticatedClient).toHaveBeenCalledWith('user-1', 'UC-own');
    expect(queryRetentionCurve).toHaveBeenCalledWith('client', expect.objectContaining({ videoId: 'vid_1', startDate: '2026-10-01' }));
    const body: unknown = await response.json();
    expect(body).toMatchObject({ success: true, points: POINTS, startDate: '2026-10-01', provisional: true });
    expect(RetentionCurveResponseSchema.safeParse(body).success).toBe(true);
  });

  it('answers a second request for the same video without calling YouTube', async () => {
    mockLookup({ data: [{ post_id: 'p1' }], error: null });
    const first: unknown = await (await get('?account=UC-own&video=vid_1')).json();
    const second: unknown = await (await get('?account=UC-own&video=vid_1')).json();
    expect(second).toEqual(first);
    expect(getAuthenticatedClient).toHaveBeenCalledTimes(1);
    expect(getYouTubeVideoInfo).toHaveBeenCalledTimes(1);
    expect(queryRetentionCurve).toHaveBeenCalledTimes(1);
    expect(takeYouTubeUserCall).toHaveBeenCalledTimes(1);
  });

  it('keeps the video for some hours and the curve for one', async () => {
    mockLookup({ data: [{ post_id: 'p1' }], error: null });
    vi.useFakeTimers({ now: new Date('2026-12-31T10:00:00Z'), toFake: ['Date'] });
    try {
      await get('?account=UC-own&video=vid_1');
      vi.setSystemTime(new Date('2026-12-31T11:00:01Z'));
      await get('?account=UC-own&video=vid_1');
      expect(getYouTubeVideoInfo).toHaveBeenCalledTimes(1);
      expect(queryRetentionCurve).toHaveBeenCalledTimes(2);
      vi.setSystemTime(new Date('2026-12-31T16:00:01Z'));
      await get('?account=UC-own&video=vid_1');
      expect(getYouTubeVideoInfo).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('serves a stored curve for its whole hour, also after the stored video expired', async () => {
    mockLookup({ data: [{ post_id: 'p1' }], error: null });
    vi.useFakeTimers({ now: new Date('2026-12-31T10:00:00Z'), toFake: ['Date'] });
    try {
      await get('?account=UC-own&video=vid_1');
      vi.setSystemTime(new Date('2026-12-31T15:30:00Z'));
      const stored: unknown = await (await get('?account=UC-own&video=vid_1')).json();
      vi.setSystemTime(new Date('2026-12-31T16:15:00Z'));
      vi.mocked(takeYouTubeUserCall).mockResolvedValue({ allowed: false, remaining: 0, retryAfterSeconds: 60 });
      const again = await get('?account=UC-own&video=vid_1');
      expect(again.status).toBe(200);
      expect(await again.json()).toEqual(stored);
      expect(queryRetentionCurve).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never gives a stored curve to another user', async () => {
    mockLookup({ data: [{ post_id: 'p1' }], error: null });
    await get('?account=UC-own&video=vid_1');
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: 'user-2', accessToken: 't' }, error: null } as never);
    await get('?account=UC-own&video=vid_1');
    expect(getAuthenticatedClient).toHaveBeenLastCalledWith('user-2', 'UC-own');
    expect(queryRetentionCurve).toHaveBeenCalledTimes(2);
  });

  it('gives a clear 429 above the daily limit and calls nothing', async () => {
    mockLookup({ data: [{ post_id: 'p1' }], error: null });
    vi.mocked(takeYouTubeUserCall).mockResolvedValue({ allowed: false, remaining: 0, retryAfterSeconds: 3600 });
    const response = await get('?account=UC-own&video=vid_1');
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('3600');
    expect(await response.json()).toEqual({
      success: false,
      error: 'You reached the daily limit of 200 YouTube readings. It starts again at midnight Pacific time.',
      errorType: 'RATE_LIMITED',
      retryAfterSeconds: 3600,
    });
    expect(getAuthenticatedClient).not.toHaveBeenCalled();
  });

  it('reports no drop for a single-point curve', async () => {
    mockLookup({ data: [{ post_id: 'p1' }], error: null });
    await expect((await get('?account=UC-own&video=vid_1')).json()).resolves.toMatchObject({ drop: null });
  });

  it('returns the steepest drop with its second from the video duration', async () => {
    mockLookup({ data: [{ post_id: 'p1' }], error: null });
    vi.mocked(getYouTubeVideoInfo).mockResolvedValueOnce({ ...OWN_VIDEO, contentDetails: { duration: 'PT50S' } });
    vi.mocked(queryRetentionCurve).mockResolvedValueOnce({ kind: 'ok', points: LEAKY_POINTS });
    const body: unknown = await (await get('?account=UC-own&video=vid_1')).json();
    expect(body).toMatchObject({
      drop: { atRatio: 0.4, atSeconds: 20, fromWatch: 0.72, toWatch: 0.3, phase: 'middle' },
    });
    expect(RetentionCurveResponseSchema.safeParse(body).success).toBe(true);
  });

  it('keeps atSeconds null when the video duration is missing or malformed', async () => {
    mockLookup({ data: [{ post_id: 'p1' }], error: null });
    for (const video of [OWN_VIDEO, { ...OWN_VIDEO, contentDetails: { duration: 'P0D' } }, { ...OWN_VIDEO, contentDetails: 'PT50S' }]) {
      __clearRetentionCacheForTests();
      vi.mocked(getYouTubeVideoInfo).mockResolvedValueOnce(video);
      vi.mocked(queryRetentionCurve).mockResolvedValueOnce({ kind: 'ok', points: LEAKY_POINTS });
      const body: unknown = await (await get('?account=UC-own&video=vid_1')).json();
      expect(body).toMatchObject({ drop: { atRatio: 0.4, atSeconds: null, phase: 'middle' } });
    }
  });

  it('rejects unknown, missing, duplicate and malformed params with 400', async () => {
    mockLookup({ data: [], error: null });
    for (const query of ['?account=UC&video=v&x=1', '?account=UC', '?account=UC&account=UD&video=v', '?account=UC&video=a%3Bb', '?account=&video=v']) {
      expect((await get(query)).status).toBe(400);
    }
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it('404s a video the caller has no snapshot of, without calling Google', async () => {
    mockLookup({ data: [], error: null });
    expect((await get('?account=UC-own&video=vid_1')).status).toBe(404);
    expect(getAuthenticatedClient).not.toHaveBeenCalled();
    expect(queryRetentionCurve).not.toHaveBeenCalled();
  });

  it('404s a video on another channel and never queries Analytics for it', async () => {
    mockLookup({ data: [{ post_id: 'p1' }], error: null });
    vi.mocked(getYouTubeVideoInfo).mockResolvedValueOnce({ snippet: { channelId: 'UC-other', publishedAt: '2026-10-01T10:00:00Z' } });
    expect((await get('?account=UC-own&video=vid_1')).status).toBe(404);
    expect(queryRetentionCurve).not.toHaveBeenCalled();
  });

  it('500s on a lookup error', async () => {
    mockLookup({ data: null, error: { message: 'boom' } });
    expect((await get('?account=UC-own&video=vid_1')).status).toBe(500);
  });

  it('returns 403 YOUTUBE_ANALYTICS_SCOPE_MISSING for a token without the Analytics scope', async () => {
    mockLookup({ data: [{ post_id: 'p1' }], error: null });
    vi.mocked(queryRetentionCurve).mockResolvedValueOnce({ kind: 'scope_missing' });
    const response = await get('?account=UC-own&video=vid_1');
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: 'YOUTUBE_ANALYTICS_SCOPE_MISSING' });
  });

  it('returns 403 YOUTUBE_RECONNECT_REQUIRED when the stored token cannot be loaded', async () => {
    mockLookup({ data: [{ post_id: 'p1' }], error: null });
    vi.mocked(getAuthenticatedClient).mockRejectedValueOnce(new AuthError('bad', 'invalid_token'));
    const response = await get('?account=UC-own&video=vid_1');
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: 'YOUTUBE_RECONNECT_REQUIRED' });
  });

  it('maps provider failures to 502 with a stable code and a deleted video to 404', async () => {
    mockLookup({ data: [{ post_id: 'p1' }], error: null });
    vi.mocked(queryRetentionCurve).mockRejectedValueOnce(new AnalyticsAuthError(403));
    let response = await get('?account=UC-own&video=vid_1');
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({ code: 'YOUTUBE_ANALYTICS_REJECTED' });

    vi.mocked(queryRetentionCurve).mockRejectedValueOnce(new Error('503'));
    response = await get('?account=UC-own&video=vid_1');
    await expect(response.json()).resolves.toMatchObject({ code: 'YOUTUBE_ANALYTICS_UNAVAILABLE' });

    vi.mocked(getYouTubeVideoInfo).mockRejectedValueOnce(new Error('Video not found'));
    expect((await get('?account=UC-own&video=vid_deleted')).status).toBe(404);
  });

  it('returns the auth error untouched', async () => {
    const denied = new Response(null, { status: 401 });
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: null, error: denied } as never);
    expect((await get('?account=UC-own&video=vid_1')).status).toBe(401);
  });
});
