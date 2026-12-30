import 'server-only';

import { getYouTubeVideoInfo, getYouTubeVideoStatistics } from '@/lib/youtube';
import { getAuthenticatedClient } from '@/lib/upload/handlers';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { getFreshSocialAccountTokens } from '@/lib/upload/fresh-token';
import { TOKEN_REFRESH_PROVIDERS, type TokenRefreshProvider } from '@/lib/social-token-refresh';
import { InstagramService } from '@/lib/instagram';
import { getLinkedInSocialActions } from '@/lib/linkedin';
import { getThreadsInsights } from '@/lib/threads';
import { getFacebookVideoInsights } from '@/lib/facebook';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { fetchBloggerPost } from '@/lib/blogger';
import { fetchDevtoArticleStats } from '@/lib/devto';
import { mastodonInstanceFromMetadata } from '@/lib/mastodon-instance';
import { fetchMastodonStatus } from '@/lib/mastodon-media';
import { fetchPinterestPinMetrics } from '@/lib/pinterest';
import { fetchThreespeakVideoInfo } from '@/lib/threespeak-stats';
import { fetchTumblrPostNotes } from '@/lib/tumblr';
import type { CounterContext, MeasuredProvider, MetricsCounters, MetricsTarget } from './post-metrics';
import { youtubeRetention } from './youtube-retention';

const BSKY_APPVIEW = 'https://public.api.bsky.app';

export function parseCount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return null;
}

export function youtubeCounters(videoInfo: unknown): MetricsCounters {
  const statistics =
    typeof videoInfo === 'object' && videoInfo !== null
      ? (videoInfo as { statistics?: unknown }).statistics
      : undefined;
  const stats = typeof statistics === 'object' && statistics !== null ? (statistics as Record<string, unknown>) : {};
  return {
    views: parseCount(stats.viewCount),
    likes: parseCount(stats.likeCount),
    comments: parseCount(stats.commentCount),
    saves: null,
  };
}

export function instagramCounters(insights: Record<string, number>): MetricsCounters {
  const read = (name: string): number | null => (name in insights ? insights[name] : null);
  return {
    views: read('views'),
    likes: read('likes'),
    comments: read('comments'),
    saves: read('saved'),
  };
}

function readObject(value: unknown, key: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return {};
  const inner = (value as Record<string, unknown>)[key];
  return typeof inner === 'object' && inner !== null ? (inner as Record<string, unknown>) : {};
}

export function blueskyCounters(getPostsBody: unknown): MetricsCounters {
  const posts = typeof getPostsBody === 'object' && getPostsBody !== null
    ? (getPostsBody as { posts?: unknown }).posts
    : undefined;
  const post = Array.isArray(posts) && typeof posts[0] === 'object' && posts[0] !== null
    ? (posts[0] as Record<string, unknown>)
    : {};
  return {
    views: null,
    likes: parseCount(post.likeCount),
    comments: parseCount(post.replyCount),
    saves: null,
  };
}

export function linkedinCounters(socialActions: unknown): MetricsCounters {
  return {
    views: null,
    likes: parseCount(readObject(socialActions, 'likesSummary').totalLikes),
    comments: parseCount(readObject(socialActions, 'commentsSummary').aggregatedTotalComments),
    saves: null,
  };
}

export function threadsCounters(insights: Record<string, number>): MetricsCounters {
  return {
    views: parseCount(insights.views),
    likes: parseCount(insights.likes),
    comments: parseCount(insights.replies),
    saves: null,
  };
}

export function facebookCounters(insights: Record<string, number>): MetricsCounters {
  return {
    views: parseCount(insights.fb_reels_total_plays ?? insights.blue_reels_play_count ?? insights.total_video_views),
    likes: parseCount(insights.likes),
    comments: parseCount(insights.comments),
    saves: null,
  };
}

function pinterestCounters(lifetime: Record<string, unknown>): MetricsCounters {
  return {
    views: parseCount(lifetime.impression),
    likes: parseCount(lifetime.reaction),
    comments: parseCount(lifetime.comment),
    saves: parseCount(lifetime.save),
  };
}

function threespeakCounters(info: Record<string, unknown>): MetricsCounters {
  return { views: parseCount(info.views), likes: null, comments: null, saves: null };
}

function devtoCounters(article: Record<string, unknown>): MetricsCounters {
  return {
    views: parseCount(article.page_views_count),
    likes: parseCount(article.public_reactions_count),
    comments: parseCount(article.comments_count),
    saves: null,
  };
}

function mastodonCounters(status: Record<string, unknown>): MetricsCounters {
  return {
    views: null,
    likes: parseCount(status.favourites_count),
    comments: parseCount(status.replies_count),
    saves: null,
  };
}

function tumblrCounters(notes: Record<string, unknown>): MetricsCounters {
  return { views: null, likes: parseCount(notes.total_likes), comments: null, saves: null };
}

function bloggerCounters(post: Record<string, unknown>): MetricsCounters {
  return { views: null, likes: null, comments: parseCount(readObject(post, 'replies').totalItems), saves: null };
}

function refreshesBeforeUse(provider: MeasuredProvider): provider is TokenRefreshProvider {
  return (TOKEN_REFRESH_PROVIDERS as readonly string[]).includes(provider);
}

function accessTokens(userId: string, provider: MeasuredProvider, accountId: string) {
  const supabase = createSupabaseServiceClient();
  return refreshesBeforeUse(provider)
    ? getFreshSocialAccountTokens(supabase, userId, provider, accountId)
    : getSocialAccountTokens(supabase, userId, provider, accountId);
}

export async function ownerAccessToken(userId: string, provider: MeasuredProvider, accountId: string): Promise<string> {
  const label = PROVIDER_LABELS[provider];
  const { tokens } = await accessTokens(userId, provider, accountId);
  if (typeof tokens.access_token !== 'string' || tokens.access_token === '') {
    throw new Error(`${label} token not found`);
  }
  if (typeof tokens.expiry_date === 'number' && Date.now() >= tokens.expiry_date) {
    throw new Error(`${label} token expired`);
  }
  return tokens.access_token;
}

function requiredText(provider: MeasuredProvider, value: unknown, field: string): string {
  if (typeof value === 'string' && value !== '') return value;
  throw new Error(`${PROVIDER_LABELS[provider]} account has no ${field}`);
}

type CounterFetcher = (userId: string, target: MetricsTarget, context: CounterContext) => Promise<MetricsCounters>;

export const NO_COUNTERS_FETCHER: CounterFetcher = async () => ({
  views: null, likes: null, comments: null, saves: null,
});

export const COUNTER_FETCHERS: Record<MeasuredProvider, CounterFetcher> = {
  async youtube(userId, target, context) {
    const client = await getAuthenticatedClient(userId, target.accountId);
    const videoInfo = await getYouTubeVideoInfo(client, target.externalId);
    return { ...youtubeCounters(videoInfo), retention: await youtubeRetention(client, videoInfo, target, context) };
  },
  async instagram(userId, target) {
    const token = await ownerAccessToken(userId, 'instagram', target.accountId);
    return instagramCounters(await new InstagramService().getMediaInsights(target.externalId, token));
  },
  async bluesky(_userId, target) {
    const url = new URL(`${BSKY_APPVIEW}/xrpc/app.bsky.feed.getPosts`);
    url.searchParams.set('uris', target.externalId);
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Bluesky getPosts failed (${response.status})`);
    return blueskyCounters(await response.json());
  },
  async linkedin(userId, target) {
    const token = await ownerAccessToken(userId, 'linkedin', target.accountId);
    return linkedinCounters(await getLinkedInSocialActions(token, target.externalId));
  },
  async threads(userId, target) {
    const token = await ownerAccessToken(userId, 'threads', target.accountId);
    return threadsCounters(await getThreadsInsights(token, target.externalId));
  },
  async facebook(userId, target) {
    const token = await ownerAccessToken(userId, 'facebook', target.accountId);
    return facebookCounters(await getFacebookVideoInsights(token, target.externalId));
  },
  async pinterest(userId, target) {
    const token = await ownerAccessToken(userId, 'pinterest', target.accountId);
    return pinterestCounters(await fetchPinterestPinMetrics(token, target.externalId));
  },
  async '3speak'(userId, target) {
    const { tokens } = await accessTokens(userId, '3speak', target.accountId);
    const owner = requiredText('3speak', tokens.handle, 'Hive username');
    return threespeakCounters(await fetchThreespeakVideoInfo(owner, target.externalId));
  },
  fanvue: NO_COUNTERS_FETCHER,
  telegram: NO_COUNTERS_FETCHER,
  async tumblr(userId, target) {
    const { tokens, account } = await accessTokens(userId, 'tumblr', target.accountId);
    const token = requiredText('tumblr', tokens.access_token, 'token');
    const blog = requiredText('tumblr', account.accountMetadata.blogIdentifier, 'blog identifier');
    return tumblrCounters(await fetchTumblrPostNotes(blog, target.externalId, token));
  },
  ghost: NO_COUNTERS_FETCHER,
  wordpress: NO_COUNTERS_FETCHER,
  async blogger(userId, target) {
    const token = await ownerAccessToken(userId, 'blogger', target.accountId);
    return bloggerCounters(await fetchBloggerPost(target.accountId, target.externalId, token));
  },
  async devto(userId, target) {
    const token = await ownerAccessToken(userId, 'devto', target.accountId);
    return devtoCounters(await fetchDevtoArticleStats(token, target.externalId));
  },
  async mastodon(userId, target) {
    const { account } = await accessTokens(userId, 'mastodon', target.accountId);
    const host = requiredText('mastodon', mastodonInstanceFromMetadata(account.accountMetadata), 'instance');
    return mastodonCounters(await fetchMastodonStatus(host, target.externalId));
  },
  hashnode: NO_COUNTERS_FETCHER,
};

export async function fetchProviderCounters(
  userId: string,
  target: MetricsTarget,
  context: CounterContext,
): Promise<MetricsCounters> {
  return COUNTER_FETCHERS[target.provider](userId, target, context);
}

export async function fetchYouTubeCounters(
  userId: string,
  accountId: string,
  videoIds: readonly string[],
): Promise<Map<string, MetricsCounters>> {
  const client = await getAuthenticatedClient(userId, accountId);
  const counters = new Map<string, MetricsCounters>();
  for (const video of await getYouTubeVideoStatistics(client, videoIds)) {
    if (typeof video !== 'object' || video === null || !('id' in video) || typeof video.id !== 'string') continue;
    counters.set(video.id, youtubeCounters(video));
  }
  return counters;
}

export async function fetchLiveCounters(userId: string, target: MetricsTarget): Promise<MetricsCounters> {
  if (target.provider === 'youtube') {
    const client = await getAuthenticatedClient(userId, target.accountId);
    return youtubeCounters(await getYouTubeVideoInfo(client, target.externalId));
  }
  return COUNTER_FETCHERS[target.provider](userId, target, { window: '3d', now: new Date() });
}
