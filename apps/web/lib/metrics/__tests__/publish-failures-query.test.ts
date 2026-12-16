import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MetricsQuery } from '../metrics-query';
import {
  fetchPublishFailuresMetrics,
  publishFailuresQueryKey,
  publishFailuresUrl,
  toPublishFailuresQuery,
} from '../publish-failures-query';

const PERSONA = '11111111-2222-4333-8444-555555555555';

const QUERY: MetricsQuery = {
  window: '28d',
  personaId: PERSONA,
  accountId: 'UC1',
  provider: 'youtube',
  postId: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('publish failures query', () => {
  it('maps the metrics filters and the failure period', () => {
    expect(toPublishFailuresQuery(QUERY, '7d')).toEqual({
      period: '7d',
      personaId: PERSONA,
      accountId: 'UC1',
      provider: 'youtube',
    });
  });

  it('builds the url with the period and only the set filters', () => {
    expect(publishFailuresUrl(toPublishFailuresQuery(QUERY, '7d'))).toBe(
      `/api/metrics/publish-failures?period=7d&persona=${PERSONA}&account=UC1&provider=youtube`,
    );
    expect(publishFailuresUrl({ period: '28d', personaId: null, accountId: null, provider: null })).toBe(
      '/api/metrics/publish-failures?period=28d',
    );
  });

  it('keys the cache by period and every filter', () => {
    expect(publishFailuresQueryKey(toPublishFailuresQuery(QUERY, '7d'))).toEqual([
      'metrics-publish-failures',
      '7d',
      PERSONA,
      'UC1',
      'youtube',
    ]);
    expect(publishFailuresQueryKey({ period: '28d', personaId: null, accountId: null, provider: null })).toEqual([
      'metrics-publish-failures',
      '28d',
      null,
      null,
      null,
    ]);
  });

  it('returns a parsed payload', async () => {
    const body = {
      success: true,
      period: '28d',
      bars: [{ provider: 'youtube', category: 'auth', count: 1, cumulativePct: 100 }],
      total: 1,
      truncated: false,
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchPublishFailuresMetrics(toPublishFailuresQuery(QUERY, '28d'))).resolves.toEqual(body);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/metrics/publish-failures?period=28d&persona=${PERSONA}&account=UC1&provider=youtube`,
    );
  });

  it('rejects a malformed payload instead of reading it as empty', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, period: '28d' }), { status: 200 })));
    await expect(fetchPublishFailuresMetrics({ period: '28d', personaId: null, accountId: null, provider: null })).resolves.toEqual({
      success: false,
      error: 'unexpected response',
    });
  });

  it('returns a status error for non-ok responses', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })));
    await expect(fetchPublishFailuresMetrics({ period: '7d', personaId: null, accountId: null, provider: null })).resolves.toEqual({
      success: false,
      error: 'status 503',
    });
  });
});
