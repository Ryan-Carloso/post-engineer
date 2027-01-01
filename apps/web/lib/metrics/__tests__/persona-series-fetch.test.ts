import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const salesRows = vi.fn();
const personaIdsOwnedBy = vi.fn();
const connectionForPersona = vi.fn();

vi.mock('@/lib/whop/whop-store', () => ({
  WhopStore: class {
    personaIdsOwnedBy = personaIdsOwnedBy;
    connectionForPersona = connectionForPersona;
    salesRows = salesRows;
  },
}));
vi.mock('../live-counts-store', () => ({
  loadLivePosts: vi.fn(async () => []),
  youtubeSeriesFor: vi.fn(async () => []),
  counterSeriesFor: vi.fn(async () => []),
}));
vi.mock('@/lib/persona-publishing-accounts', () => ({
  getPersonaDefaultAccounts: vi.fn(async () => ({})),
}));

import { fetchPersonaSeries } from '../persona-series-fetch';
import { counterSeriesFor, loadLivePosts, youtubeSeriesFor } from '../live-counts-store';
import { getPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';

const PERSONA = '11111111-2222-4333-8444-555555555555';

function sale(index: number): Record<string, unknown> {
  const today = new Date().toISOString().slice(0, 10);
  return {
    kind: 'new_sale', amount: '1.00', currency: 'usd', credited: true,
    created_at: `${today}T00:00:${String(index % 60).padStart(2, '0')}.000Z`,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  personaIdsOwnedBy.mockResolvedValue([PERSONA]);
  connectionForPersona.mockResolvedValue({ business_id: 'biz-1' });
});

describe('fetchPersonaSeries Whop sales', () => {
  it('pages through every sales row instead of stopping at the first page', async () => {
    salesRows.mockImplementation(async ({ offset }: { offset: number }) => {
      if (offset === 0) return Array.from({ length: 500 }, (_, index) => sale(index));
      if (offset === 500) return Array.from({ length: 500 }, (_, index) => sale(index));
      return [sale(0), sale(1)];
    });
    const result = await fetchPersonaSeries({} as never, 'user-1', { personaId: PERSONA, period: '7d' });
    expect(salesRows).toHaveBeenCalledTimes(3);
    expect(salesRows.mock.calls.map((call) => call[0].offset)).toEqual([0, 500, 1000]);
    expect(result.whop.totalSales).toBe(1002);
    expect(result.whop.connected).toBe(true);
  });

  it('bounds the sales read to the requested range, not every sale since its start', async () => {
    salesRows.mockResolvedValue([sale(0)]);
    await fetchPersonaSeries({} as never, 'user-1', { personaId: PERSONA, period: 'custom', from: '2026-01-05', to: '2026-01-11' });
    expect(salesRows.mock.calls[0]?.[0]).toMatchObject({
      sinceIso: '2026-01-05T00:00:00.000Z',
      untilIso: '2026-01-12T00:00:00.000Z',
    });
  });

  it('stops reading sales at the row maximum instead of paging without a limit', async () => {
    salesRows.mockImplementation(async ({ offset }: { offset: number }) =>
      offset < 50_000 ? Array.from({ length: 500 }, (_, index) => sale(index)) : []);
    const result = await fetchPersonaSeries({} as never, 'user-1', { personaId: PERSONA, period: '7d' });
    expect(salesRows).toHaveBeenCalledTimes(10);
    expect(result.whop.totalSales).toBe(5000);
  });

  it('reads a single page when fewer rows than the page size exist', async () => {
    salesRows.mockResolvedValue([sale(0)]);
    const result = await fetchPersonaSeries({} as never, 'user-1', { personaId: PERSONA, period: '7d' });
    expect(salesRows).toHaveBeenCalledTimes(1);
    expect(result.whop.totalSales).toBe(1);
  });

  it('anchors every window to today even when the network series is stale', async () => {
    const today = new Date().toISOString().slice(0, 10);
    vi.mocked(youtubeSeriesFor).mockResolvedValue([{
      target: { postId: 'p-1', personaId: PERSONA, publishedAt: '2026-11-01T10:00:00.000Z', provider: 'youtube', accountId: 'yt', externalId: 'vid-1', title: null },
      days: [{ date: '2020-01-01', views: 10, likes: 1, comments: 0 }],
      fetchedAt: '2020-01-01T08:00:00.000Z',
    }] as never);
    vi.mocked(getPersonaDefaultAccounts).mockResolvedValue({ youtube: ['yt'] } as never);
    salesRows.mockResolvedValue([sale(0)]);
    const result = await fetchPersonaSeries({} as never, 'user-1', { personaId: PERSONA, period: 'custom', from: today, to: today });
    expect(result.days).toEqual([today]);
    expect(result.networks).toEqual([
      { provider: 'youtube', views: [null], interactions: [null], dataThrough: '2020-01-01' },
    ]);
    expect(result.whop.days).toEqual([today]);
    expect(result.whop.totalSales).toBe(1);
    expect(salesRows.mock.calls[0]?.[0].sinceIso).toBe(`${today}T00:00:00.000Z`);
  });

  it('merges the counter series of the other networks into the result', async () => {
    const today = new Date().toISOString().slice(0, 10);
    vi.mocked(youtubeSeriesFor).mockResolvedValue([]);
    vi.mocked(getPersonaDefaultAccounts).mockResolvedValue({} as never);
    vi.mocked(counterSeriesFor).mockResolvedValue([{
      target: { postId: 'p-2', personaId: PERSONA, publishedAt: '2026-11-01T10:00:00.000Z', provider: 'instagram', accountId: 'ig', externalId: 'reel-1', title: 'Reel' },
      days: [{ date: today, views: 42, likes: 3, comments: 1 }],
      fetchedAt: null,
    }] as never);
    salesRows.mockResolvedValue([]);
    const result = await fetchPersonaSeries({} as never, 'user-1', { personaId: PERSONA, period: 'custom', from: today, to: today });
    expect(result.days).toEqual([today]);
    expect(result.networks).toEqual([
      { provider: 'instagram', views: [42], interactions: [4], dataThrough: today },
    ]);
    expect(result.posts.map((post) => [post.postId, post.views])).toEqual([['p-2', 42]]);
  });

  it('fills the days YouTube has not reported and counts every loaded post', async () => {
    const dayAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const target = { postId: 'p-3', personaId: PERSONA, publishedAt: '2026-11-01T10:00:00.000Z', provider: 'youtube', accountId: 'yt', externalId: 'vid-3', title: null };
    vi.mocked(loadLivePosts).mockResolvedValue(Array.from({ length: 80 }, () => ({})) as never);
    vi.mocked(getPersonaDefaultAccounts).mockResolvedValue({} as never);
    vi.mocked(youtubeSeriesFor).mockResolvedValue([{ target, days: [{ date: dayAgo(3), views: 10, likes: 0, comments: 0 }], fetchedAt: null }] as never);
    vi.mocked(counterSeriesFor).mockResolvedValue([{
      target,
      days: [
        { date: dayAgo(1), views: null, likes: null, comments: null },
        { date: dayAgo(0), views: 7, likes: 0, comments: 0 },
      ],
      fetchedAt: null,
    }] as never);
    salesRows.mockResolvedValue([]);
    const result = await fetchPersonaSeries({} as never, 'user-1', { personaId: PERSONA, period: '7d' });
    expect(result.networks[0]).toMatchObject({ views: [null, null, null, 10, null, null, 7], dataThrough: dayAgo(3) });
    expect(vi.mocked(youtubeSeriesFor).mock.calls[0]?.[4]).toMatchObject({ maxPosts: 80 });
    expect(vi.mocked(counterSeriesFor).mock.calls[0]?.[3]).toMatchObject({ maxPosts: 80, since: dayAgo(13), until: dayAgo(0) });
  });

  it('surfaces no bound providers when the persona is not owned by the caller', async () => {
    const notFound = new Error('Persona not found.') as Error & { code?: string };
    notFound.code = 'PERSONA_NOT_FOUND';
    vi.mocked(getPersonaDefaultAccounts).mockRejectedValue(notFound);
    vi.mocked(youtubeSeriesFor).mockResolvedValue([]);
    vi.mocked(counterSeriesFor).mockResolvedValue([]);
    personaIdsOwnedBy.mockResolvedValue([]);
    const client = {} as never;
    const result = await fetchPersonaSeries(client, 'user-1', { personaId: PERSONA, period: '7d' });
    expect(getPersonaDefaultAccounts).toHaveBeenCalledWith(client, PERSONA, 'user-1');
    expect(result.networks).toEqual([]);
  });

  it('reports no connection and reads no sales when the persona is not owned', async () => {
    personaIdsOwnedBy.mockResolvedValue([]);
    const result = await fetchPersonaSeries({} as never, 'user-1', { personaId: PERSONA, period: '7d' });
    expect(salesRows).not.toHaveBeenCalled();
    expect(result.whop).toMatchObject({ connected: false, totalSales: 0 });
  });
});

describe('fetchPersonaSeries site links', () => {
  it('adds the newest post link to a bound network, and none when nothing was published there', async () => {
    salesRows.mockResolvedValue([]);
    vi.mocked(loadLivePosts).mockResolvedValueOnce([{
      id: 'post-1', personaId: PERSONA, publishedAt: '2026-12-29T10:00:00.000Z',
      outcomes: [{ provider: 'mastodon', status: 'published', permalink: 'https://mastodon.social/@a/1' }],
    }]);
    vi.mocked(getPersonaDefaultAccounts).mockResolvedValueOnce({ mastodon: ['m-1'], tumblr: ['t-1'] } as never);
    const result = await fetchPersonaSeries({} as never, 'user-1', { personaId: PERSONA, period: '7d' });
    const links = Object.fromEntries(result.networks.map((network) => [network.provider, network.siteUrl]));
    expect(links).toEqual({ mastodon: 'https://mastodon.social/@a/1', tumblr: undefined });
  });
});
