import 'server-only';

import { ThreadsError } from '@/lib/errors';
import { abortError, sleepWithSignal } from '@/lib/async-signal';
import { readMetaErrorCode, readMetaErrorSubcode } from '@/lib/meta-error-code';

export const THREADS_TEXT_MAX_CHARS = 500;
export const THREADS_VIDEO_MAX_BYTES = 1024 * 1024 * 1024;

export const THREADS_SCOPES = ['threads_basic', 'threads_content_publish', 'threads_manage_insights', 'threads_manage_replies'] as const;

const THREADS_AUTHORIZE_URL = 'https://threads.com/oauth/authorize';
const THREADS_API = 'https://graph.threads.com';
const THREADS_GRAPH = `${THREADS_API}/v1.0`;
const REQUEST_TIMEOUT_MS = 15_000;
const CONTAINER_POLL_INTERVAL_MS = 10_000;
const CONTAINER_POLL_MAX_ATTEMPTS = 30;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new ThreadsError(`THREADS_ENV_MISSING: ${name} is not defined`, 500);
  }
  return value;
}

async function readBody(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => null);
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
}

function describeFailure(body: Record<string, unknown>, status: number): string {
  const error = body.error;
  if (typeof error === 'object' && error !== null) {
    const message = (error as Record<string, unknown>).message;
    if (typeof message === 'string' && message !== '') return message;
  }
  if (typeof body.error_message === 'string' && body.error_message !== '') return body.error_message;
  return `status ${status}`;
}

function requestSignal(signal: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return signal === undefined ? timeout : AbortSignal.any([timeout, signal]);
}

async function threadsFetch(
  code: string,
  url: string,
  init?: RequestInit,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const response = await fetch(url, { ...init, signal: requestSignal(signal) });
  const body = await readBody(response);
  if (!response.ok) {
    throw new ThreadsError(`${code}: ${describeFailure(body, response.status)}`, response.status, readMetaErrorCode(body), readMetaErrorSubcode(body));
  }
  return body;
}

function formPost(params: Record<string, string>): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  };
}

function requireId(code: string, body: Record<string, unknown>): string {
  if (typeof body.id !== 'string' || body.id === '') {
    throw new ThreadsError(`${code}: missing id`, 502);
  }
  return body.id;
}

export function buildThreadsAuthorizationUrl(state: string, redirectUriOverride?: string): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: requireEnv('THREADS_CLIENT_ID'),
    redirect_uri: redirectUriOverride ?? requireEnv('THREADS_REDIRECT_URI'),
    state,
    scope: THREADS_SCOPES.join(','),
  });
  return `${THREADS_AUTHORIZE_URL}?${params.toString()}`;
}

export interface ThreadsToken {
  access_token: string;
  expires_in: number;
}

export async function exchangeThreadsCodeForToken(code: string, redirectUriOverride?: string): Promise<ThreadsToken> {
  const clientSecret = requireEnv('THREADS_CLIENT_SECRET');
  const shortLived = await threadsFetch(
    'THREADS_TOKEN_FAILED',
    `${THREADS_API}/oauth/access_token`,
    formPost({
      client_id: requireEnv('THREADS_CLIENT_ID'),
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      redirect_uri: redirectUriOverride ?? requireEnv('THREADS_REDIRECT_URI'),
      code,
    }),
  );
  if (typeof shortLived.access_token !== 'string' || shortLived.access_token === '') {
    throw new ThreadsError('THREADS_TOKEN_FAILED: missing access_token', 502);
  }
  const params = new URLSearchParams({
    grant_type: 'th_exchange_token',
    client_secret: clientSecret,
    access_token: shortLived.access_token,
  });
  const longLived = await threadsFetch('THREADS_TOKEN_FAILED', `${THREADS_API}/access_token?${params.toString()}`);
  if (typeof longLived.access_token !== 'string' || longLived.access_token === '') {
    throw new ThreadsError('THREADS_TOKEN_FAILED: missing long-lived access_token', 502);
  }
  return {
    access_token: longLived.access_token,
    expires_in: typeof longLived.expires_in === 'number' ? longLived.expires_in : 5_184_000,
  };
}

export async function refreshThreadsToken(accessToken: string): Promise<ThreadsToken> {
  const params = new URLSearchParams({ grant_type: 'th_refresh_token', access_token: accessToken });
  const body = await threadsFetch('THREADS_TOKEN_REFRESH_FAILED', `${THREADS_API}/refresh_access_token?${params.toString()}`);
  if (typeof body.access_token !== 'string' || body.access_token === '') {
    throw new ThreadsError('THREADS_TOKEN_REFRESH_FAILED: missing access_token', 502);
  }
  if (typeof body.expires_in !== 'number' || body.expires_in <= 0) {
    throw new ThreadsError('THREADS_TOKEN_REFRESH_FAILED: missing expires_in', 502);
  }
  return { access_token: body.access_token, expires_in: body.expires_in };
}

export interface ThreadsProfile {
  id: string;
  username: string | null;
  profilePictureUrl: string | null;
}

export async function fetchThreadsProfile(accessToken: string): Promise<ThreadsProfile> {
  const params = new URLSearchParams({
    fields: 'id,username,threads_profile_picture_url',
    access_token: accessToken,
  });
  const body = await threadsFetch('THREADS_PROFILE_FAILED', `${THREADS_GRAPH}/me?${params.toString()}`);
  return {
    id: requireId('THREADS_PROFILE_FAILED', body),
    username: typeof body.username === 'string' ? body.username : null,
    profilePictureUrl:
      typeof body.threads_profile_picture_url === 'string' ? body.threads_profile_picture_url : null,
  };
}

export interface ThreadsPublishResult {
  postId: string;
  permalink: string | null;
}

export interface PublishThreadsMediaInput {
  accessToken: string;
  userId: string;
  media: { kind: 'video' | 'image'; url: string };
  mediaUrls?: string[];
  text: string;
  aiLabel?: boolean;
  sleep?: (ms: number) => Promise<void>;
  onPermalinkError?: (error: unknown) => void;
  signal?: AbortSignal;
}

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export type ThreadsContainerState = 'processing' | 'ready' | 'published';

export async function readThreadsContainer(
  containerId: string,
  accessToken: string,
  signal?: AbortSignal,
): Promise<ThreadsContainerState> {
  const params = new URLSearchParams({ fields: 'status,error_message', access_token: accessToken });
  const body = await threadsFetch(
    'THREADS_CONTAINER_FAILED',
    `${THREADS_GRAPH}/${encodeURIComponent(containerId)}?${params.toString()}`,
    undefined,
    signal,
  );
  if (body.status === 'FINISHED') return 'ready';
  if (body.status === 'PUBLISHED') return 'published';
  if (body.status === 'ERROR' || body.status === 'EXPIRED') {
    throw new ThreadsError(`THREADS_CONTAINER_FAILED: ${describeFailure(body, 502)}`, 502, undefined, undefined, {
      remoteTerminal: true,
    });
  }
  return 'processing';
}

async function waitForContainer(
  containerId: string,
  accessToken: string,
  sleep: (ms: number) => Promise<void>,
  signal: AbortSignal | undefined,
): Promise<void> {
  for (let attempt = 0; attempt < CONTAINER_POLL_MAX_ATTEMPTS; attempt += 1) {
    if (signal?.aborted === true) throw abortError(signal);
    if ((await readThreadsContainer(containerId, accessToken, signal)) === 'ready') return;
    await sleepWithSignal(CONTAINER_POLL_INTERVAL_MS, sleep, signal);
  }
  throw new ThreadsError('THREADS_CONTAINER_TIMEOUT: container did not finish processing', 504);
}

async function createThreadsCarouselContainer(input: PublishThreadsMediaInput, urls: string[]): Promise<string> {
  const { accessToken, userId, text } = input;
  const children: string[] = [];
  for (const url of urls) {
    const child = await threadsFetch(
      'THREADS_CONTAINER_FAILED',
      `${THREADS_GRAPH}/${encodeURIComponent(userId)}/threads`,
      formPost({ media_type: 'IMAGE', image_url: url, is_carousel_item: 'true', access_token: accessToken }),
      input.signal,
    );
    const childId = requireId('THREADS_CONTAINER_FAILED', child);
    await waitForContainer(childId, accessToken, input.sleep ?? realSleep, input.signal);
    children.push(childId);
  }
  const container = await threadsFetch(
    'THREADS_CONTAINER_FAILED',
    `${THREADS_GRAPH}/${encodeURIComponent(userId)}/threads`,
    formPost({
      media_type: 'CAROUSEL',
      children: children.join(','),
      text,
      ...(input.aiLabel === true ? { is_made_with_ai: 'true' } : {}),
      access_token: accessToken,
    }),
    input.signal,
  );
  return requireId('THREADS_CONTAINER_FAILED', container);
}

export async function createThreadsContainer(input: PublishThreadsMediaInput): Promise<string> {
  const { accessToken, userId, media, text } = input;
  if (media.kind === 'image' && input.mediaUrls !== undefined && input.mediaUrls.length > 1) {
    return createThreadsCarouselContainer(input, input.mediaUrls);
  }
  const mediaParams: Record<string, string> = media.kind === 'image' ? { media_type: 'IMAGE', image_url: media.url } : { media_type: 'VIDEO', video_url: media.url };
  const container = await threadsFetch(
    'THREADS_CONTAINER_FAILED',
    `${THREADS_GRAPH}/${encodeURIComponent(userId)}/threads`,
    formPost({ ...mediaParams, text, ...(input.aiLabel === true ? { is_made_with_ai: 'true' } : {}), access_token: accessToken }),
    input.signal,
  );
  return requireId('THREADS_CONTAINER_FAILED', container);
}

export async function publishThreadsContainer(
  input: Pick<PublishThreadsMediaInput, 'accessToken' | 'userId' | 'onPermalinkError' | 'signal'>,
  containerId: string,
): Promise<ThreadsPublishResult> {
  const { accessToken, userId } = input;
  const published = await threadsFetch(
    'THREADS_PUBLISH_FAILED',
    `${THREADS_GRAPH}/${encodeURIComponent(userId)}/threads_publish`,
    formPost({ creation_id: containerId, access_token: accessToken }),
    input.signal,
  );
  const postId = requireId('THREADS_PUBLISH_FAILED', published);

  let permalink: string | null = null;
  try {
    const params = new URLSearchParams({ fields: 'permalink', access_token: accessToken });
    const media = await threadsFetch(
      'THREADS_PERMALINK_FAILED',
      `${THREADS_GRAPH}/${encodeURIComponent(postId)}?${params.toString()}`,
      undefined,
      input.signal,
    );
    permalink = typeof media.permalink === 'string' ? media.permalink : null;
  } catch (error) {
    input.onPermalinkError?.(error);
  }
  return { postId, permalink };
}

export async function publishThreadsMedia(input: PublishThreadsMediaInput): Promise<ThreadsPublishResult> {
  const containerId = await createThreadsContainer(input);
  await waitForContainer(containerId, input.accessToken, input.sleep ?? realSleep, input.signal);
  return publishThreadsContainer(input, containerId);
}

export async function getThreadsInsights(accessToken: string, mediaId: string): Promise<Record<string, number>> {
  const params = new URLSearchParams({ metric: 'views,likes,replies', access_token: accessToken });
  const body = await threadsFetch(
    'THREADS_INSIGHTS_FAILED',
    `${THREADS_GRAPH}/${encodeURIComponent(mediaId)}/insights?${params.toString()}`,
  );
  const insights: Record<string, number> = {};
  for (const entry of Array.isArray(body.data) ? body.data : []) {
    const record = entry as { name?: unknown; values?: Array<{ value?: unknown }> };
    const value = record.values?.[0]?.value;
    if (typeof record.name === 'string' && typeof value === 'number') insights[record.name] = value;
  }
  return insights;
}
