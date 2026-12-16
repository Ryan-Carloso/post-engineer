import 'server-only';

import { withCallSignal } from '@/lib/call-signal';
import { FACEBOOK_API_VERSION } from '@/lib/facebook';
import { isJsonRecord, readJsonRecord, readJsonString, type JsonRecord } from '@/lib/json-record';
import type { LiveProvider } from '@/lib/contracts/live';
import { scrubLiveSecrets } from '@/lib/live-scrub';

const REQUEST_TIMEOUT_MS = 15_000;
const YOUTUBE_API = 'https://youtube.googleapis.com/youtube/v3';
const FACEBOOK_GRAPH = `https://graph.facebook.com/${FACEBOOK_API_VERSION}`;

export interface LiveConnection {
  streamUrl: string;
  streamKey: string;
}

export interface CreatedProviderLive {
  externalId: string;
  externalStreamId: string | null;
  permalink: string | null;
  connection: LiveConnection;
}

export type LiveFetch = typeof fetch;

function providerErrorMessage(body: JsonRecord | null, status: number, secret: string): string {
  const error = body === null ? null : readJsonRecord(body, 'error');
  const message = error === null ? null : readJsonString(error, 'message');
  return scrubLiveSecrets(message === null ? `status ${status}` : message, [secret]);
}

async function providerFetch(
  code: string,
  fetchFn: LiveFetch,
  url: string,
  init: RequestInit,
  secret: string,
): Promise<JsonRecord> {
  const signal = withCallSignal(undefined, REQUEST_TIMEOUT_MS);
  const response = await fetchFn(url, { ...init, signal });
  const parsed: unknown = await response.json().catch(() => null);
  const body = isJsonRecord(parsed) ? parsed : null;
  if (!response.ok) {
    throw new Error(`${code}: ${providerErrorMessage(body, response.status, secret)}`);
  }
  if (body === null) throw new Error(`${code}: invalid response body`);
  return body;
}

function jsonPost(accessToken: string, payload: JsonRecord): RequestInit {
  return {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  };
}

function formPost(accessToken: string, params: Record<string, string>): RequestInit {
  return {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(params).toString(),
  };
}

export interface CreateProviderLiveInput {
  accessToken: string;
  accountId: string;
  title: string;
  description: string;
  now: Date;
  fetchFn?: LiveFetch;
}

export async function createYouTubeLive(input: CreateProviderLiveInput): Promise<CreatedProviderLive> {
  const fetchFn = input.fetchFn ?? fetch;
  const broadcast = await providerFetch(
    'YOUTUBE_LIVE_CREATE_FAILED',
    fetchFn,
    `${YOUTUBE_API}/liveBroadcasts?part=snippet,status,contentDetails`,
    jsonPost(input.accessToken, {
      snippet: {
        title: input.title,
        description: input.description,
        scheduledStartTime: input.now.toISOString(),
      },
      status: {
        privacyStatus: 'public',
        selfDeclaredMadeForKids: false,
      },
      contentDetails: {
        enableAutoStart: true,
        enableAutoStop: true,
        monitorStream: { enableMonitorStream: false },
      },
    }),
    input.accessToken,
  );
  const broadcastId = readJsonString(broadcast, 'id');
  if (broadcastId === null) throw new Error('YOUTUBE_LIVE_CREATE_FAILED: missing broadcast id');
  let streamId: string | null = null;
  try {
    const stream = await providerFetch(
      'YOUTUBE_LIVE_CREATE_FAILED',
      fetchFn,
      `${YOUTUBE_API}/liveStreams?part=snippet,cdn,contentDetails`,
      jsonPost(input.accessToken, {
        snippet: { title: input.title },
        cdn: {
          ingestionType: 'rtmp',
          resolution: 'variable',
          frameRate: 'variable',
        },
        contentDetails: { isReusable: false },
      }),
      input.accessToken,
    );
    streamId = readJsonString(stream, 'id');
    const cdn = readJsonRecord(stream, 'cdn');
    const ingestion = cdn === null ? null : readJsonRecord(cdn, 'ingestionInfo');
    const streamUrl =
      ingestion === null
        ? null
        : readJsonString(ingestion, 'rtmpsIngestionAddress') ?? readJsonString(ingestion, 'ingestionAddress');
    const streamKey = ingestion === null ? null : readJsonString(ingestion, 'streamName');
    if (streamId === null || streamUrl === null || streamKey === null) {
      throw new Error('YOUTUBE_LIVE_CREATE_FAILED: missing stream ingestion info');
    }
    const bindParams = new URLSearchParams({
      id: broadcastId,
      streamId,
      part: 'id,contentDetails',
    });
    await providerFetch(
      'YOUTUBE_LIVE_CREATE_FAILED',
      fetchFn,
      `${YOUTUBE_API}/liveBroadcasts/bind?${bindParams.toString()}`,
      jsonPost(input.accessToken, {}),
      input.accessToken,
    );
    const connection: LiveConnection = { streamUrl, streamKey };
    return {
      externalId: broadcastId,
      externalStreamId: streamId,
      permalink: `https://www.youtube.com/watch?v=${broadcastId}`,
      connection,
    };
  } catch (error) {
    await deleteYouTubeBroadcast(input.accessToken, broadcastId, fetchFn).catch(() => null);
    if (streamId !== null) {
      await deleteYouTubeStream(input.accessToken, streamId, fetchFn).catch(() => null);
    }
    throw error;
  }
}

async function deleteYouTubeBroadcast(
  accessToken: string,
  broadcastId: string,
  fetchFn: LiveFetch,
): Promise<void> {
  const params = new URLSearchParams({ id: broadcastId });
  const signal = withCallSignal(undefined, REQUEST_TIMEOUT_MS);
  await fetchFn(`${YOUTUBE_API}/liveBroadcasts?${params.toString()}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
    signal,
  });
}

async function deleteYouTubeStream(accessToken: string, streamId: string, fetchFn: LiveFetch): Promise<void> {
  const params = new URLSearchParams({ id: streamId });
  const signal = withCallSignal(undefined, REQUEST_TIMEOUT_MS);
  await fetchFn(`${YOUTUBE_API}/liveStreams?${params.toString()}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
    signal,
  });
}

export async function endYouTubeLive(
  accessToken: string,
  broadcastId: string,
  fetchFn: LiveFetch = fetch,
): Promise<void> {
  const params = new URLSearchParams({
    id: broadcastId,
    broadcastStatus: 'complete',
    part: 'status',
  });
  await providerFetch(
    'YOUTUBE_LIVE_END_FAILED',
    fetchFn,
    `${YOUTUBE_API}/liveBroadcasts/transition?${params.toString()}`,
    jsonPost(accessToken, {}),
    accessToken,
  );
}

export function splitStreamUrl(secureStreamUrl: string): LiveConnection | null {
  const cut = secureStreamUrl.lastIndexOf('/');
  if (cut <= 'rtmps://'.length || cut === secureStreamUrl.length - 1) return null;
  const streamUrl = secureStreamUrl.slice(0, cut);
  const streamKey = secureStreamUrl.slice(cut + 1);
  if (!streamUrl.startsWith('rtmp://') && !streamUrl.startsWith('rtmps://')) return null;
  return { streamUrl, streamKey };
}

export async function createFacebookLive(input: CreateProviderLiveInput): Promise<CreatedProviderLive> {
  const fetchFn = input.fetchFn ?? fetch;
  const page = encodeURIComponent(input.accountId);
  const created = await providerFetch(
    'FACEBOOK_LIVE_CREATE_FAILED',
    fetchFn,
    `${FACEBOOK_GRAPH}/${page}/live_videos`,
    formPost(input.accessToken, {
      status: 'LIVE_NOW',
      title: input.title,
      description: input.description,
      fields: 'id,secure_stream_url,permalink_url',
    }),
    input.accessToken,
  );
  const liveId = readJsonString(created, 'id');
  const secureStreamUrl = readJsonString(created, 'secure_stream_url');
  const connection = secureStreamUrl === null ? null : splitStreamUrl(secureStreamUrl);
  if (liveId === null || secureStreamUrl === null || connection === null) {
    if (liveId !== null) {
      await endFacebookLive(input.accessToken, liveId, fetchFn).catch(() => null);
    }
    throw new Error(
      liveId === null || secureStreamUrl === null
        ? 'FACEBOOK_LIVE_CREATE_FAILED: missing live id or stream url'
        : 'FACEBOOK_LIVE_CREATE_FAILED: unusable stream url',
    );
  }
  const rawPermalink = readJsonString(created, 'permalink_url');
  let permalink: string | null = null;
  if (rawPermalink !== null) {
    if (rawPermalink.startsWith('https://')) {
      permalink = rawPermalink;
    } else if (rawPermalink.startsWith('/')) {
      permalink = `https://www.facebook.com${rawPermalink}`;
    } else {
      permalink = `https://www.facebook.com/${rawPermalink}`;
    }
  }
  return {
    externalId: liveId,
    externalStreamId: null,
    permalink,
    connection,
  };
}

export async function endFacebookLive(
  accessToken: string,
  liveVideoId: string,
  fetchFn: LiveFetch = fetch,
): Promise<void> {
  await providerFetch(
    'FACEBOOK_LIVE_END_FAILED',
    fetchFn,
    `${FACEBOOK_GRAPH}/${encodeURIComponent(liveVideoId)}`,
    formPost(accessToken, { end_live_video: 'true' }),
    accessToken,
  );
}

export interface CreateKickLiveInput extends CreateProviderLiveInput {
  categoryId?: number;
}

export async function createKickLive(input: CreateKickLiveInput): Promise<CreatedProviderLive> {
  const fetchFn = input.fetchFn ?? fetch;
  const { fetchKickChannel, updateKickChannel } = await import('@/lib/kick');
  const channel = await fetchKickChannel(input.accessToken, fetchFn);
  if (channel.streamUrl === null || channel.streamKey === null) {
    throw new Error(
      'KICK_LIVE_CREATE_FAILED: Kick did not return a stream url and key. Reconnect the Kick account and accept the stream key read permission, then create the live again.',
    );
  }
  if (!channel.streamUrl.startsWith('rtmp://') && !channel.streamUrl.startsWith('rtmps://')) {
    throw new Error('KICK_LIVE_CREATE_FAILED: Kick returned an unusable stream url.');
  }
  await updateKickChannel(
    input.accessToken,
    input.categoryId === undefined
      ? { title: input.title }
      : { title: input.title, categoryId: input.categoryId },
    fetchFn,
  );
  const connection: LiveConnection = { streamUrl: channel.streamUrl, streamKey: channel.streamKey };
  return {
    externalId: channel.broadcasterUserId ?? input.accountId,
    externalStreamId: null,
    permalink: channel.slug === null ? null : `https://kick.com/${channel.slug}`,
    connection,
  };
}

export const LIVE_PROVIDER_LABEL: Record<LiveProvider, string> = {
  youtube: 'YouTube',
  facebook: 'Facebook',
  rumble: 'Rumble',
  kick: 'Kick',
};

export async function createOAuthProviderLive(
  provider: Exclude<LiveProvider, 'rumble'>,
  input: CreateProviderLiveInput,
  categoryId?: number,
): Promise<CreatedProviderLive> {
  if (provider === 'youtube') return createYouTubeLive(input);
  if (provider === 'kick') return createKickLive(categoryId === undefined ? input : { ...input, categoryId });
  return createFacebookLive(input);
}
