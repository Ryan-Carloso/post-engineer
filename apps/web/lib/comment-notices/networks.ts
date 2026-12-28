import 'server-only';

import { commentRequest } from '@/lib/first-comment/http';
import { ownerAccessToken } from '@/lib/metrics/provider-counters';
import { getAuthenticatedClient } from '@/lib/upload/handlers';
import { getYouTubeClient } from '@/lib/youtube';

const BLUESKY_THREAD = 'https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread';
const INSTAGRAM_GRAPH = 'https://graph.instagram.com/v23.0';
const YOUTUBE_TIMEOUT_MS = 15_000;
const YOUTUBE_MAX_THREADS = 100;
const INSTAGRAM_MAX_COMMENTS = 50;

export interface FoundComment {
  externalId: string;
  at: string;
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null)
    : [];
}

function child(value: unknown, key: string): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null) return null;
  const inner = (value as Record<string, unknown>)[key];
  return typeof inner === 'object' && inner !== null ? (inner as Record<string, unknown>) : null;
}

function youtubeComments(items: unknown, channelId: string): FoundComment[] {
  const found: FoundComment[] = [];
  for (const thread of records(items)) {
    const snippet = child(thread, 'snippet');
    const videoId = snippet?.videoId;
    if (typeof videoId !== 'string') continue;
    const comments = [child(snippet, 'topLevelComment'), ...records(child(thread, 'replies')?.comments)];
    for (const comment of comments) {
      const detail = child(comment, 'snippet');
      const at = detail?.publishedAt;
      if (typeof at !== 'string' || child(detail, 'authorChannelId')?.value === channelId) continue;
      found.push({ externalId: videoId, at });
    }
  }
  return found;
}

function blueskyComments(body: unknown, uri: string): FoundComment[] {
  const owner = uri.split('/')[2];
  const found: FoundComment[] = [];
  for (const reply of records(child(body, 'thread')?.replies)) {
    const post = child(reply, 'post');
    const at = post?.indexedAt;
    if (typeof at !== 'string' || child(post, 'author')?.did === owner) continue;
    found.push({ externalId: uri, at });
  }
  return found;
}

function instagramComments(body: unknown, mediaId: string): FoundComment[] {
  const owner = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).username : undefined;
  const found: FoundComment[] = [];
  for (const comment of records(child(body, 'comments')?.data)) {
    if (typeof comment.timestamp !== 'string') continue;
    if (typeof owner === 'string' && comment.username === owner) continue;
    found.push({ externalId: mediaId, at: comment.timestamp });
  }
  return found;
}

export async function readYouTubeComments(userId: string, channelId: string): Promise<FoundComment[]> {
  const youtube = await getYouTubeClient(await getAuthenticatedClient(userId, channelId));
  const response = await youtube.commentThreads.list(
    {
      part: ['snippet', 'replies'],
      allThreadsRelatedToChannelId: channelId,
      order: 'time',
      maxResults: YOUTUBE_MAX_THREADS,
    },
    { timeout: YOUTUBE_TIMEOUT_MS },
  );
  return youtubeComments(response.data.items, channelId);
}

export async function readBlueskyComments(uri: string): Promise<FoundComment[]> {
  const params = new URLSearchParams({ uri, depth: '1', parentHeight: '0' });
  return blueskyComments(await commentRequest('BLUESKY_COMMENTS_READ_FAILED', `${BLUESKY_THREAD}?${params.toString()}`, {}), uri);
}

export async function readInstagramComments(userId: string, accountId: string, mediaId: string): Promise<FoundComment[]> {
  const params = new URLSearchParams({
    fields: `username,comments.limit(${INSTAGRAM_MAX_COMMENTS}){username,timestamp}`,
    access_token: await ownerAccessToken(userId, 'instagram', accountId),
  });
  const url = `${INSTAGRAM_GRAPH}/${encodeURIComponent(mediaId)}?${params.toString()}`;
  return instagramComments(await commentRequest('INSTAGRAM_COMMENTS_READ_FAILED', url, {}), mediaId);
}
