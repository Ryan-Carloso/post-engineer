import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/mastodon-media', () => ({ fetchMastodonStatus: vi.fn() }));
vi.mock('@/lib/youtube', () => ({ getYouTubeVideoInfo: vi.fn(), getYouTubeVideoStatistics: vi.fn() }));
vi.mock('../youtube-retention', () => ({ youtubeRetention: vi.fn() }));
vi.mock('@/lib/upload/handlers', () => ({ getAuthenticatedClient: vi.fn() }));
vi.mock('@/lib/linkedin', () => ({ getLinkedInSocialActions: vi.fn() }));
vi.mock('@/lib/threads', () => ({ getThreadsInsights: vi.fn() }));
vi.mock('@/lib/facebook', () => ({ getFacebookVideoInsights: vi.fn() }));
vi.mock('@/lib/social-accounts', () => ({ getSocialAccountTokens: vi.fn() }));
vi.mock('@/lib/upload/fresh-token', () => ({ getFreshSocialAccountTokens: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({})) }));
const { getMediaInsights } = vi.hoisted(() => ({ getMediaInsights: vi.fn() }));
vi.mock('@/lib/instagram', () => ({
  InstagramService: class {
    getMediaInsights = getMediaInsights;
  },
}));

import {
  COUNTER_FETCHERS,
  blueskyCounters,
  fetchLiveCounters,
  fetchProviderCounters,
  fetchYouTubeCounters,
  instagramCounters,
  linkedinCounters,
  parseCount,
  youtubeCounters,
} from '../provider-counters';
import { getLinkedInSocialActions } from '@/lib/linkedin';
import { fetchMastodonStatus } from '@/lib/mastodon-media';
import { getThreadsInsights } from '@/lib/threads';
import { getFacebookVideoInsights } from '@/lib/facebook';
import { SOCIAL_PROVIDERS } from '@/lib/providers/registry';
import { getYouTubeVideoInfo, getYouTubeVideoStatistics } from '@/lib/youtube';
import { getAuthenticatedClient } from '@/lib/upload/handlers';
import { youtubeRetention } from '../youtube-retention';

const CTX = { window: '7d' as const, now: new Date('2026-11-07T12:00:00Z') };
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { getFreshSocialAccountTokens } from '@/lib/upload/fresh-token';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('parseCount', () => {
  it('accepts numbers and decimal strings, rejects anything else', () => {
    expect(parseCount('1200')).toBe(1200);
    expect(parseCount(7)).toBe(7);
    expect(parseCount('12a')).toBeNull();
    expect(parseCount(undefined)).toBeNull();
    expect(parseCount(Number.NaN)).toBeNull();
  });
});

describe('youtubeCounters', () => {
  it('maps statistics and keeps hidden counters null', () => {
    expect(youtubeCounters({ statistics: { viewCount: '1200', commentCount: '9' } })).toEqual({
      views: 1200,
      likes: null,
      comments: 9,
      saves: null,
    });
    expect(youtubeCounters(null)).toEqual({ views: null, likes: null, comments: null, saves: null });
  });
});

describe('instagramCounters', () => {
  it('maps insights names, missing metrics stay null', () => {
    expect(instagramCounters({ views: 500, saved: 3 })).toEqual({ views: 500, likes: null, comments: null, saves: 3 });
  });
});

describe('fetchProviderCounters', () => {
  it('reads YouTube statistics with the owner account client', async () => {
    vi.mocked(getAuthenticatedClient).mockResolvedValue('client' as never);
    const videoInfo = { statistics: { viewCount: '10', likeCount: '2', commentCount: '1' } };
    vi.mocked(getYouTubeVideoInfo).mockResolvedValue(videoInfo);
    const retention = { status: 'no_data' as const, analyticsViews: null, engagedViews: null, averageViewDurationSeconds: null, averageViewPercentage: null, contentType: null, startDate: null, endDate: null };
    vi.mocked(youtubeRetention).mockResolvedValue(retention);

    const counters = await fetchProviderCounters('user-1', { provider: 'youtube', accountId: 'yt', externalId: 'vid' }, CTX);

    expect(getAuthenticatedClient).toHaveBeenCalledWith('user-1', 'yt');
    expect(getYouTubeVideoInfo).toHaveBeenCalledWith('client', 'vid');
    expect(youtubeRetention).toHaveBeenCalledWith('client', videoInfo, { provider: 'youtube', accountId: 'yt', externalId: 'vid' }, CTX);
    expect(counters).toEqual({ views: 10, likes: 2, comments: 1, saves: null, retention });
  });

  it('reads Instagram insights with the token refreshed before the call', async () => {
    vi.mocked(getFreshSocialAccountTokens).mockResolvedValue({ tokens: { access_token: 'tok' } } as never);
    getMediaInsights.mockResolvedValue({ views: 50, likes: 4, comments: 1, saved: 2 });

    const counters = await fetchProviderCounters('user-1', { provider: 'instagram', accountId: 'ig', externalId: 'm1' }, CTX);

    expect(getFreshSocialAccountTokens).toHaveBeenCalledWith({}, 'user-1', 'instagram', 'ig');
    expect(getMediaInsights).toHaveBeenCalledWith('m1', 'tok');
    expect(counters).toEqual({ views: 50, likes: 4, comments: 1, saves: 2 });
  });

  it('throws on a missing or expired Instagram token without calling the API', async () => {
    vi.mocked(getFreshSocialAccountTokens).mockResolvedValueOnce({ tokens: {} } as never);
    await expect(
      fetchProviderCounters('user-1', { provider: 'instagram', accountId: 'ig', externalId: 'm1' }, CTX),
    ).rejects.toThrow('Instagram token not found');

    vi.mocked(getFreshSocialAccountTokens).mockResolvedValueOnce({
      tokens: { access_token: 'tok', expiry_date: Date.now() - 1000 },
    } as never);
    await expect(
      fetchProviderCounters('user-1', { provider: 'instagram', accountId: 'ig', externalId: 'm1' }, CTX),
    ).rejects.toThrow('Instagram token expired');
    expect(getMediaInsights).not.toHaveBeenCalled();
  });

  it('reports a refresh that cannot read the account instead of masking it', async () => {
    vi.mocked(getFreshSocialAccountTokens).mockRejectedValueOnce(new Error('token row is gone'));
    getMediaInsights.mockClear();

    await expect(
      fetchProviderCounters('user-1', { provider: 'instagram', accountId: 'ig', externalId: 'm1' }, CTX),
    ).rejects.toThrow('token row is gone');
    expect(getMediaInsights).not.toHaveBeenCalled();
  });

  it('reads Threads insights with the token refreshed before the call', async () => {
    vi.mocked(getFreshSocialAccountTokens).mockResolvedValue({ tokens: { access_token: 'th-tok' } } as never);
    vi.mocked(getThreadsInsights).mockResolvedValue({ views: 7, likes: 2, replies: 1 });

    const counters = await fetchProviderCounters('user-1', { provider: 'threads', accountId: 'th', externalId: 'p1' }, CTX);

    expect(getFreshSocialAccountTokens).toHaveBeenCalledWith({}, 'user-1', 'threads', 'th');
    expect(getThreadsInsights).toHaveBeenCalledWith('th-tok', 'p1');
    expect(counters).toEqual({ views: 7, likes: 2, comments: 1, saves: null });
  });
});

describe('COUNTER_FETCHERS', () => {
  it('has a fetcher for every provider in SOCIAL_PROVIDERS and nothing else', () => {
    expect(Object.keys(COUNTER_FETCHERS).sort()).toEqual([...SOCIAL_PROVIDERS].sort());
  });
});

describe('blueskyCounters', () => {
  it('maps likes and replies, views and saves stay null', () => {
    expect(blueskyCounters({ posts: [{ likeCount: 5, replyCount: 2, repostCount: 1 }] })).toEqual({
      views: null,
      likes: 5,
      comments: 2,
      saves: null,
    });
    expect(blueskyCounters({ posts: [] })).toEqual({ views: null, likes: null, comments: null, saves: null });
  });
});

describe('linkedinCounters', () => {
  it('maps the social actions summaries, missing ones stay null', () => {
    expect(linkedinCounters({ likesSummary: { totalLikes: 7 }, commentsSummary: { aggregatedTotalComments: 3 } })).toEqual({
      views: null,
      likes: 7,
      comments: 3,
      saves: null,
    });
    expect(linkedinCounters({})).toEqual({ views: null, likes: null, comments: null, saves: null });
  });
});

describe('fetchProviderCounters (bluesky, linkedin)', () => {
  it('reads Bluesky counters from the public AppView by post uri', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ posts: [{ likeCount: 4, replyCount: 1 }] })));
    vi.stubGlobal('fetch', fetchMock);

    const counters = await fetchProviderCounters('user-1', { provider: 'bluesky', accountId: 'did', externalId: 'at://did/app.bsky.feed.post/r' }, CTX);

    const url = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(url.startsWith('https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?')).toBe(true);
    expect(new URL(url).searchParams.get('uris')).toBe('at://did/app.bsky.feed.post/r');
    expect(counters).toEqual({ views: null, likes: 4, comments: 1, saves: null });
    vi.unstubAllGlobals();
  });

  it('throws when the Bluesky AppView answers non-2xx', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 502 })));
    await expect(
      fetchProviderCounters('user-1', { provider: 'bluesky', accountId: 'did', externalId: 'at://x' }, CTX),
    ).rejects.toThrow('Bluesky getPosts failed (502)');
    vi.unstubAllGlobals();
  });

  it('reads LinkedIn social actions with the owner token', async () => {
    vi.mocked(getFreshSocialAccountTokens).mockResolvedValue({ tokens: { access_token: 'li-tok' } } as never);
    vi.mocked(getLinkedInSocialActions).mockResolvedValue({ likesSummary: { totalLikes: 9 } });

    const counters = await fetchProviderCounters('user-1', { provider: 'linkedin', accountId: 'li', externalId: 'urn:li:share:1' }, CTX);

    expect(getFreshSocialAccountTokens).toHaveBeenCalledWith({}, 'user-1', 'linkedin', 'li');
    expect(getLinkedInSocialActions).toHaveBeenCalledWith('li-tok', 'urn:li:share:1');
    expect(counters).toEqual({ views: null, likes: 9, comments: null, saves: null });
  });

  it('throws on an expired LinkedIn token without calling the API', async () => {
    vi.mocked(getFreshSocialAccountTokens).mockResolvedValue({
      tokens: { access_token: 'li-tok', expiry_date: Date.now() - 1000 },
    } as never);
    await expect(
      fetchProviderCounters('user-1', { provider: 'linkedin', accountId: 'li', externalId: 'urn:li:share:1' }, CTX),
    ).rejects.toThrow('LinkedIn token expired');
    expect(getLinkedInSocialActions).not.toHaveBeenCalled();
  });
});

describe('fetchProviderCounters (facebook)', () => {
  it("reads the video insights with the owner's Page token", async () => {
    vi.mocked(getFreshSocialAccountTokens).mockResolvedValueOnce({ tokens: { access_token: 'page-tok' } } as never);
    vi.mocked(getFacebookVideoInsights).mockResolvedValue({ total_video_views: 40, likes: 6, comments: 1 });

    const counters = await fetchProviderCounters('user-1', { provider: 'facebook', accountId: '111', externalId: 'vid-1' }, CTX);

    expect(getFreshSocialAccountTokens).toHaveBeenCalledWith({}, 'user-1', 'facebook', '111');
    expect(getFacebookVideoInsights).toHaveBeenCalledWith('page-tok', 'vid-1');
    expect(counters).toEqual({ views: 40, likes: 6, comments: 1, saves: null });
  });

  it('throws when the Page has no stored token, without calling Facebook', async () => {
    vi.mocked(getFreshSocialAccountTokens).mockResolvedValueOnce({ tokens: {} } as never);
    await expect(
      fetchProviderCounters('user-1', { provider: 'facebook', accountId: '111', externalId: 'vid-1' }, CTX),
    ).rejects.toThrow('Facebook');
    expect(getFacebookVideoInsights).not.toHaveBeenCalled();
  });
});

describe('fetchProviderCounters (networks read over HTTP)', () => {
  const NONE = { views: null, likes: null, comments: null, saves: null };

  function answer(body: unknown, status = 200): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), {
      status, headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  function stored(tokens: Record<string, unknown>, accountMetadata: Record<string, unknown> = {}): void {
    const record = { tokens, account: { accountMetadata } } as never;
    vi.mocked(getSocialAccountTokens).mockResolvedValue(record);
    vi.mocked(getFreshSocialAccountTokens).mockResolvedValue(record);
  }

  function requested(fetchMock: ReturnType<typeof vi.fn>): string {
    return String(fetchMock.mock.calls[0][0]);
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads 3Speak views by Hive owner and permlink', async () => {
    stored({ handle: 'alice' });
    const fetchMock = answer({ cid: 'x', views: 42 });
    await expect(fetchProviderCounters('user-1', { provider: '3speak', accountId: 'a', externalId: 'abcd1234' }, CTX))
      .resolves.toEqual({ ...NONE, views: 42 });
    expect(requested(fetchMock)).toBe('https://play.3speak.tv/api/embed?v=alice%2Fabcd1234&info=true');
  });

  it('reports a failed 3Speak read with its HTTP status', async () => {
    stored({ handle: 'alice' });
    answer({}, 404);
    await expect(fetchProviderCounters('user-1', { provider: '3speak', accountId: 'a', externalId: 'abcd1234' }, CTX))
      .rejects.toMatchObject({ status: 404 });
  });

  it('reads Pinterest lifetime impressions as views', async () => {
    stored({ access_token: 'tok' });
    const fetchMock = answer({ id: '9', pin_metrics: { '90d': { impression: 1 }, lifetime_metrics: { impression: 20, reaction: 3, comment: 2 } } });
    await expect(fetchProviderCounters('user-1', { provider: 'pinterest', accountId: 'a', externalId: '9' }, CTX))
      .resolves.toEqual({ views: 20, likes: 3, comments: 2, saves: null });
    expect(requested(fetchMock)).toBe('https://api.pinterest.com/v5/pins/9?pin_metrics=true');
  });

  it('keeps Pinterest counters null when the Pin has no metrics', async () => {
    stored({ access_token: 'tok' });
    answer({ id: '9', pin_metrics: null });
    await expect(fetchProviderCounters('user-1', { provider: 'pinterest', accountId: 'a', externalId: '9' }, CTX))
      .resolves.toEqual(NONE);
  });

  it('finds the Dev.to article in the author list and reads its views', async () => {
    stored({ access_token: 'key' });
    answer([{ id: 1, page_views_count: 5 }, { id: 2, page_views_count: 70, public_reactions_count: 4, comments_count: 1 }]);
    await expect(fetchProviderCounters('user-1', { provider: 'devto', accountId: 'a', externalId: '2' }, CTX))
      .resolves.toEqual({ views: 70, likes: 4, comments: 1, saves: null });
  });

  it('looks for an older Dev.to article on the next page', async () => {
    stored({ access_token: 'key' });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(Array.from({ length: 100 }, (_, index) => ({ id: index + 1000 }))))
      .mockResolvedValueOnce(Response.json([{ id: 2, page_views_count: 70 }]));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchProviderCounters('user-1', { provider: 'devto', accountId: 'a', externalId: '2' }, CTX))
      .resolves.toMatchObject({ views: 70 });
    expect(String(fetchMock.mock.calls[1][0])).toContain('page=2');
  });

  it('reports a rejected Dev.to key', async () => {
    stored({ access_token: 'key' });
    answer({ error: 'unauthorized' }, 401);
    await expect(fetchProviderCounters('user-1', { provider: 'devto', accountId: 'a', externalId: '2' }, CTX))
      .rejects.toMatchObject({ code: 'invalid_credentials' });
  });

  it('reports a Dev.to article that is no longer listed as gone', async () => {
    stored({ access_token: 'key' });
    answer([{ id: 1, page_views_count: 5 }]);
    await expect(fetchProviderCounters('user-1', { provider: 'devto', accountId: 'a', externalId: '2' }, CTX))
      .rejects.toMatchObject({ statusCode: 404 });
  });

  it('reads Tumblr likes from the post notes', async () => {
    stored({ access_token: 'tok' }, { blogIdentifier: 't:abc' });
    const fetchMock = answer({ meta: { status: 200 }, response: { notes: [], total_notes: 9, total_likes: 6 } });
    await expect(fetchProviderCounters('user-1', { provider: 'tumblr', accountId: 'a', externalId: '77' }, CTX))
      .resolves.toEqual({ ...NONE, likes: 6 });
    expect(requested(fetchMock)).toBe('https://api.tumblr.com/v2/blog/t%3Aabc/notes?id=77&mode=conversation');
  });

  it('reads Blogger comments from the post', async () => {
    stored({ access_token: 'tok' });
    const fetchMock = answer({ id: '5', replies: { totalItems: '3' } });
    await expect(fetchProviderCounters('user-1', { provider: 'blogger', accountId: '101', externalId: '5' }, CTX))
      .resolves.toEqual({ ...NONE, comments: 3 });
    expect(requested(fetchMock)).toBe('https://www.googleapis.com/blogger/v3/blogs/101/posts/5?fetchBody=false');
  });

  it('reads Mastodon favourites and replies from the account instance', async () => {
    stored({ access_token: 'tok' }, { instance: 'mastodon.social' });
    vi.mocked(fetchMastodonStatus).mockResolvedValue({ favourites_count: 8, replies_count: 2 });
    await expect(fetchProviderCounters('user-1', { provider: 'mastodon', accountId: 'a', externalId: '11' }, CTX))
      .resolves.toEqual({ ...NONE, likes: 8, comments: 2 });
    expect(fetchMastodonStatus).toHaveBeenCalledWith('mastodon.social', '11');
  });

  it('fails instead of guessing when an account lacks what the read needs', async () => {
    stored({ access_token: 'tok' });
    const fetchMock = answer({});
    for (const provider of ['3speak', 'tumblr', 'mastodon'] as const) {
      await expect(fetchProviderCounters('user-1', { provider, accountId: 'a', externalId: '1' }, CTX)).rejects.toThrow('account has no');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('fetchLiveCounters', () => {
  it('reads YouTube statistics only, with no Analytics query', async () => {
    vi.mocked(getAuthenticatedClient).mockResolvedValue('client' as never);
    vi.mocked(getYouTubeVideoInfo).mockResolvedValue({ statistics: { viewCount: '42', likeCount: '3', commentCount: '1' } });
    const counters = await fetchLiveCounters('user-1', { provider: 'youtube', accountId: 'yt', externalId: 'vid' });
    expect(getYouTubeVideoInfo).toHaveBeenCalledWith('client', 'vid');
    expect(youtubeRetention).not.toHaveBeenCalled();
    expect(counters).toEqual({ views: 42, likes: 3, comments: 1, saves: null });
  });

  it('reads other networks through their usual counters', async () => {
    vi.mocked(getFreshSocialAccountTokens).mockResolvedValue({ tokens: { access_token: 'tok' } } as never);
    getMediaInsights.mockResolvedValue({ views: 5, likes: 1, comments: 0, saved: 0 });
    const counters = await fetchLiveCounters('user-1', { provider: 'instagram', accountId: 'ig', externalId: 'm1' });
    expect(counters).toEqual({ views: 5, likes: 1, comments: 0, saves: 0 });
  });
});

describe('fetchYouTubeCounters', () => {
  it('maps each answered video to its counts and skips broken entries', async () => {
    vi.mocked(getYouTubeVideoStatistics).mockResolvedValue([{ id: 'a', statistics: { viewCount: '12' } }, null, {}]);
    const counters = await fetchYouTubeCounters('user-1', 'yt', ['a', 'b']);
    expect([...counters]).toEqual([['a', { views: 12, likes: null, comments: null, saves: null }]]);
  });
});
