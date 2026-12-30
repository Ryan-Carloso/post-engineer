import { withCallSignal } from '@/lib/call-signal';
import { FacebookError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { isPermanentFacebookInsightsError, readMetaErrorCode, readMetaErrorSubcode } from '@/lib/meta-error-code';

export const FACEBOOK_TEXT_MAX_CHARS = 63206;
export const FACEBOOK_VIDEO_MAX_BYTES = 4 * 1024 * 1024 * 1024;

export const FACEBOOK_SCOPES = [
  'public_profile',
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
] as const;

export const FACEBOOK_API_VERSION = 'v23.0';
const FACEBOOK_DIALOG_URL = `https://www.facebook.com/${FACEBOOK_API_VERSION}/dialog/oauth`;
const FACEBOOK_GRAPH_ORIGIN = 'https://graph.facebook.com';
const FACEBOOK_GRAPH = `${FACEBOOK_GRAPH_ORIGIN}/${FACEBOOK_API_VERSION}`;
const FACEBOOK_GRAPH_VIDEO = `https://graph-video.facebook.com/${FACEBOOK_API_VERSION}`;
const REQUEST_TIMEOUT_MS = 15_000;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new FacebookError(`FACEBOOK_ENV_MISSING: ${name} is not defined`, 500);
  }
  return value;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRecord(body: JsonRecord, key: string): JsonRecord | null {
  const value = body[key];
  return isRecord(value) ? value : null;
}

function readOptionalString(body: JsonRecord, key: string): string | null {
  const value = body[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

function readOptionalCount(body: JsonRecord, key: string): number | null {
  const value = body[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function describeFailure(body: JsonRecord | null, status: number): string {
  const error = body === null ? null : readRecord(body, 'error');
  const message = error === null ? null : readOptionalString(error, 'message');
  return message ?? `status ${status}`;
}

async function facebookFetch(code: string, url: string, init: RequestInit = {}): Promise<JsonRecord> {
  const signal = withCallSignal(init.signal ?? undefined, REQUEST_TIMEOUT_MS);
  const response = await fetch(url, { ...init, signal });
  const parsed: unknown = await response.json().catch(() => null);
  const body = isRecord(parsed) ? parsed : null;
  if (!response.ok) {
    throw new FacebookError(`${code}: ${describeFailure(body, response.status)}`, response.status, readMetaErrorCode(body), readMetaErrorSubcode(body));
  }
  if (body === null) {
    throw new FacebookError(`${code}: invalid response body`, 502);
  }
  return body;
}

function bearer(accessToken: string): RequestInit {
  return { headers: { Authorization: `Bearer ${accessToken}` } };
}

function callInit(init: RequestInit, signal: AbortSignal | undefined): RequestInit {
  return signal === undefined ? init : { ...init, signal };
}

function formPost(params: Record<string, string>, accessToken?: string): RequestInit {
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(accessToken === undefined ? {} : { Authorization: `Bearer ${accessToken}` }),
    },
    body: new URLSearchParams(params).toString(),
  };
}

function graphUrl(path: string, params: Record<string, string> = {}): string {
  const query = new URLSearchParams(params).toString();
  return `${FACEBOOK_GRAPH}/${path}${query === '' ? '' : `?${query}`}`;
}

function requireAccessToken(code: string, body: JsonRecord): string {
  const token = readOptionalString(body, 'access_token');
  if (token === null) throw new FacebookError(`${code}: missing access_token`, 502);
  return token;
}

export function buildFacebookAuthorizationUrl(state: string, redirectUriOverride?: string): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: requireEnv('FACEBOOK_CLIENT_ID'),
    redirect_uri: redirectUriOverride ?? requireEnv('FACEBOOK_REDIRECT_URI'),
    state,
    scope: FACEBOOK_SCOPES.join(','),
  });
  return `${FACEBOOK_DIALOG_URL}?${params.toString()}`;
}

export interface FacebookUserToken {
  accessToken: string;
  expiresInSeconds: number;
}

function parseExpiresIn(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function describeExpiresInSubcase(value: unknown): string {
  if (value === undefined) return 'absent';
  if (typeof value === 'number') return 'non-positive';
  if (typeof value === 'string') return 'string';
  if (value === null) return 'null';
  return typeof value;
}

async function fetchDebugTokenExpiresInSeconds(accessToken: string): Promise<number | null> {
  const appAccessToken = `${requireEnv('FACEBOOK_CLIENT_ID')}|${requireEnv('FACEBOOK_CLIENT_SECRET')}`;
  const body = await facebookFetch(
    'FACEBOOK_TOKEN_FAILED',
    graphUrl('debug_token', { input_token: accessToken, access_token: appAccessToken }),
  );
  const data = readRecord(body, 'data');
  const expiresAt = data === null ? null : readOptionalCount(data, 'expires_at');
  if (expiresAt === null) return null;
  const seconds = Math.floor(expiresAt - Date.now() / 1000);
  return seconds > 0 ? seconds : null;
}

async function readUserToken(body: JsonRecord): Promise<FacebookUserToken> {
  const accessToken = requireAccessToken('FACEBOOK_TOKEN_FAILED', body);
  const expiresIn = parseExpiresIn(body.expires_in);
  if (expiresIn !== null) {
    return { accessToken, expiresInSeconds: expiresIn };
  }
  const subcase = describeExpiresInSubcase(body.expires_in);
  logger.warn('[facebook] expires_in unusable in token exchange response, falling back to debug_token', {
    response_keys: Object.keys(body),
    expires_in_type: typeof body.expires_in,
    expires_in_subcase: subcase,
  });
  let debugExpiresIn: number | null = null;
  let debugFailure: unknown = null;
  try {
    debugExpiresIn = await fetchDebugTokenExpiresInSeconds(accessToken);
  } catch (caught) {
    debugFailure = caught;
  }
  if (debugExpiresIn !== null) {
    return { accessToken, expiresInSeconds: debugExpiresIn };
  }
  const error = new FacebookError(
    `FACEBOOK_TOKEN_FAILED: expires_in unusable (${subcase}); debug_token returned no usable expires_at`,
    502,
  );
  if (debugFailure !== null) {
    Object.assign(error, { cause: debugFailure });
  }
  throw error;
}

async function exchangeForLongLivedUserToken(tokenToExchange: string): Promise<FacebookUserToken> {
  const longLived = await facebookFetch(
    'FACEBOOK_TOKEN_FAILED',
    graphUrl('oauth/access_token'),
    formPost({
      grant_type: 'fb_exchange_token',
      client_id: requireEnv('FACEBOOK_CLIENT_ID'),
      client_secret: requireEnv('FACEBOOK_CLIENT_SECRET'),
      fb_exchange_token: tokenToExchange,
    }),
  );
  return readUserToken(longLived);
}

export async function exchangeFacebookCodeForToken(
  code: string,
  redirectUriOverride?: string,
): Promise<FacebookUserToken> {
  const shortLived = await facebookFetch(
    'FACEBOOK_TOKEN_FAILED',
    graphUrl('oauth/access_token'),
    formPost({
      client_id: requireEnv('FACEBOOK_CLIENT_ID'),
      client_secret: requireEnv('FACEBOOK_CLIENT_SECRET'),
      redirect_uri: redirectUriOverride ?? requireEnv('FACEBOOK_REDIRECT_URI'),
      code,
    }),
  );
  return exchangeForLongLivedUserToken(requireAccessToken('FACEBOOK_TOKEN_FAILED', shortLived));
}

export async function refreshFacebookTokenFromPayload(
  tokens: { access_token?: unknown; refresh_token?: unknown },
  providerAccountId: string,
): Promise<{ accessToken: string; refreshToken: string; expiresInSeconds: number }> {
  const storedUserToken = typeof tokens.refresh_token === 'string' ? tokens.refresh_token : '';
  if (storedUserToken === '') {
    throw new FacebookError('FACEBOOK_TOKEN_FAILED: refresh token is missing. Reconnect the Page.', 401);
  }
  const userToken = await exchangeForLongLivedUserToken(storedUserToken);
  const pages = await fetchFacebookPages(userToken.accessToken);
  const page = pages.find((candidate) => candidate.id === providerAccountId);
  if (page === undefined) {
    throw new FacebookError(
      `FACEBOOK_TOKEN_FAILED: Page ${providerAccountId} is no longer managed by this Facebook account. Reconnect the Page.`,
      401,
    );
  }
  return {
    accessToken: page.pageAccessToken,
    refreshToken: userToken.accessToken,
    expiresInSeconds: userToken.expiresInSeconds,
  };
}

export interface FacebookPageProfile {
  id: string;
  name: string | null;
  category: string | null;
  pictureUrl: string | null;
  followersCount: number | null;
}

export interface FacebookPage extends FacebookPageProfile {
  pageAccessToken: string;
}

function readPicture(body: JsonRecord): string | null {
  const picture = readRecord(body, 'picture');
  const data = picture === null ? null : readRecord(picture, 'data');
  return data === null ? null : readOptionalString(data, 'url');
}

function readProfile(body: JsonRecord, id: string): FacebookPageProfile {
  return {
    id,
    name: readOptionalString(body, 'name'),
    category: readOptionalString(body, 'category'),
    pictureUrl: readPicture(body),
    followersCount: readOptionalCount(body, 'fan_count'),
  };
}

function readNextPage(body: JsonRecord): string | null {
  const paging = readRecord(body, 'paging');
  const next = paging === null ? null : readOptionalString(paging, 'next');
  if (next === null) return null;
  try {
    return new URL(next).origin === FACEBOOK_GRAPH_ORIGIN ? next : null;
  } catch {
    return null;
  }
}

export const MAX_PAGE_LIST_PAGES = 5;
const PROFILE_FIELDS = 'id,name,category,picture{url},fan_count';

export async function fetchFacebookPages(userAccessToken: string): Promise<FacebookPage[]> {
  const pages: FacebookPage[] = [];
  let nextUrl: string | null = graphUrl('me/accounts', { fields: `${PROFILE_FIELDS},access_token` });

  for (let index = 0; index < MAX_PAGE_LIST_PAGES && nextUrl !== null; index += 1) {
    const body: JsonRecord = await facebookFetch('FACEBOOK_PAGES_FAILED', nextUrl, bearer(userAccessToken));
    const entries: unknown[] = Array.isArray(body.data) ? body.data : [];
    for (const entry of entries) {
      if (!isRecord(entry)) continue;
      const id = readOptionalString(entry, 'id');
      const pageAccessToken = readOptionalString(entry, 'access_token');
      if (id === null || pageAccessToken === null) continue;
      pages.push({ ...readProfile(entry, id), pageAccessToken });
    }
    nextUrl = readNextPage(body);
  }
  return pages;
}

export async function fetchFacebookPageProfile(
  pageId: string,
  pageAccessToken: string,
): Promise<FacebookPageProfile> {
  const body = await facebookFetch(
    'FACEBOOK_PROFILE_FAILED',
    graphUrl(encodeURIComponent(pageId), { fields: PROFILE_FIELDS }),
    bearer(pageAccessToken),
  );
  const id = readOptionalString(body, 'id');
  if (id === null) throw new FacebookError('FACEBOOK_PROFILE_FAILED: missing id', 502);
  return readProfile(body, id);
}

export interface FacebookPublishResult {
  postId: string;
  permalink: string | null;
  aiLabelApplied: boolean;
}

export interface PublishFacebookMediaInput {
  pageAccessToken: string;
  pageId: string;
  media: { kind: 'video' | 'image'; url: string };
  mediaUrls?: string[];
  description: string;
  aiLabel?: boolean;
  signal?: AbortSignal;
  onPermalinkError: (error: unknown) => void;
  onAiLabelError?: (error: unknown) => void;
}

async function publishFacebookPhotoAlbum(input: PublishFacebookMediaInput): Promise<string> {
  const page = encodeURIComponent(input.pageId);
  const photoIds: string[] = [];
  const mediaUrls = input.mediaUrls;
  if (mediaUrls === undefined) {
    throw new FacebookError('FACEBOOK_PUBLISH_FAILED: carousel media urls missing', 502);
  }
  for (const url of mediaUrls) {
    const photo = await facebookFetch(
      'FACEBOOK_PUBLISH_FAILED',
      `${FACEBOOK_GRAPH}/${page}/photos`,
      callInit(formPost({ url, published: 'false' }, input.pageAccessToken), input.signal),
    );
    const photoId = readOptionalString(photo, 'id');
    if (photoId === null) throw new FacebookError('FACEBOOK_PUBLISH_FAILED: missing id', 502);
    photoIds.push(photoId);
  }
  const attached: Record<string, string> = { message: input.description };
  photoIds.forEach((photoId, index) => {
    attached[`attached_media[${index}]`] = JSON.stringify({ media_fbid: photoId });
  });
  const feed = await facebookFetch(
    'FACEBOOK_PUBLISH_FAILED',
    `${FACEBOOK_GRAPH}/${page}/feed`,
    callInit(formPost(attached, input.pageAccessToken), input.signal),
  );
  const postId = readOptionalString(feed, 'id');
  if (postId === null) throw new FacebookError('FACEBOOK_PUBLISH_FAILED: missing id', 502);
  return postId;
}

const FACEBOOK_AI_LABEL_GRAPH = `${FACEBOOK_GRAPH_ORIGIN}/v27.0`;

async function resolveAiLabelTarget(
  published: JsonRecord,
  mediaId: string,
  input: PublishFacebookMediaInput,
): Promise<string | null> {
  const fromPublish = readOptionalString(published, 'post_id');
  if (fromPublish !== null) return fromPublish;
  const media = await facebookFetch(
    'FACEBOOK_AI_LABEL_LOOKUP_FAILED',
    graphUrl(encodeURIComponent(mediaId), { fields: 'post_id' }),
    callInit(bearer(input.pageAccessToken), input.signal),
  );
  return readOptionalString(media, 'post_id');
}

export function absolutePermalink(raw: string): string {
  if (raw.startsWith('https://')) return raw;
  return `https://www.facebook.com${raw.startsWith('/') ? '' : '/'}${raw}`;
}

export async function publishFacebookMedia(
  input: PublishFacebookMediaInput,
): Promise<FacebookPublishResult> {
  const page = encodeURIComponent(input.pageId);
  const isAlbum = input.media.kind === 'image' && input.mediaUrls !== undefined && input.mediaUrls.length > 1;
  let published: JsonRecord;
  if (isAlbum) {
    published = { id: await publishFacebookPhotoAlbum(input) };
  } else if (input.media.kind === 'image') {
    published = await facebookFetch(
      'FACEBOOK_PUBLISH_FAILED',
      `${FACEBOOK_GRAPH}/${page}/photos`,
      callInit(formPost({ url: input.media.url, message: input.description }, input.pageAccessToken), input.signal),
    );
  } else {
    published = await facebookFetch(
      'FACEBOOK_PUBLISH_FAILED',
      `${FACEBOOK_GRAPH_VIDEO}/${page}/videos`,
      callInit(formPost({ file_url: input.media.url, description: input.description }, input.pageAccessToken), input.signal),
    );
  }
  const postId = readOptionalString(published, 'id');
  if (postId === null) throw new FacebookError('FACEBOOK_PUBLISH_FAILED: missing id', 502);

  let aiLabelApplied = false;
  if (input.aiLabel === true) {
    let labelTarget: string | null = null;
    let lookupError: unknown = null;
    let lookupFailed = false;
    try {
      labelTarget = await resolveAiLabelTarget(published, postId, input);
    } catch (error) {
      lookupFailed = true;
      lookupError = error;
    }
    if (lookupFailed) {
      input.onAiLabelError?.(lookupError);
    } else if (labelTarget === null) {
      input.onAiLabelError?.(
        new FacebookError('FACEBOOK_AI_LABEL_FAILED: Meta returned no Page post id for this media', 502, undefined, undefined, { aiLabelUnsupported: true }),
      );
    } else {
      try {
        await facebookFetch(
          'FACEBOOK_AI_LABEL_FAILED',
          `${FACEBOOK_AI_LABEL_GRAPH}/${encodeURIComponent(labelTarget)}`,
          callInit(formPost({ is_ai_generated: 'true' }, input.pageAccessToken), input.signal),
        );
        aiLabelApplied = true;
      } catch (error) {
        input.onAiLabelError?.(error);
      }
    }
  }

  let permalink: string | null = null;
  try {
    const media = await facebookFetch(
      'FACEBOOK_PERMALINK_FAILED',
      graphUrl(encodeURIComponent(postId), { fields: 'permalink_url' }),
      callInit(bearer(input.pageAccessToken), input.signal),
    );
    const raw = readOptionalString(media, 'permalink_url');
    permalink = raw === null ? null : absolutePermalink(raw);
  } catch (error) {
    input.onPermalinkError(error);
  }
  return { postId, permalink, aiLabelApplied };
}

function readSummaryTotal(body: JsonRecord, key: string): number | null {
  const node = readRecord(body, key);
  const summary = node === null ? null : readRecord(node, 'summary');
  return summary === null ? null : readOptionalCount(summary, 'total_count');
}

async function fetchFacebookViewsBody(pageAccessToken: string, id: string): Promise<JsonRecord | null> {
  try {
    return await facebookFetch(
      'FACEBOOK_INSIGHTS_FAILED',
      graphUrl(`${id}/video_insights`, { metric: 'total_video_views' }),
      bearer(pageAccessToken),
    );
  } catch (error) {
    if (!isPermanentFacebookInsightsError(error)) throw error;
    return null;
  }
}

export async function getFacebookVideoInsights(
  pageAccessToken: string,
  videoId: string,
): Promise<Record<string, number>> {
  const insights: Record<string, number> = {};
  const id = encodeURIComponent(videoId);

  const viewsBody = await fetchFacebookViewsBody(pageAccessToken, id);
  const entries: unknown[] = viewsBody !== null && Array.isArray(viewsBody.data) ? viewsBody.data : [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const name = readOptionalString(entry, 'name');
    const values: unknown[] = Array.isArray(entry.values) ? entry.values : [];
    const first = values[0];
    const value = isRecord(first) ? readOptionalCount(first, 'value') : null;
    if (name !== null && value !== null) insights[name] = value;
  }

  const summaryBody = await facebookFetch(
    'FACEBOOK_INSIGHTS_FAILED',
    graphUrl(id, { fields: 'likes.summary(true).limit(0),comments.summary(true).limit(0)' }),
    bearer(pageAccessToken),
  );
  const likes = readSummaryTotal(summaryBody, 'likes');
  if (likes !== null) insights.likes = likes;
  const comments = readSummaryTotal(summaryBody, 'comments');
  if (comments !== null) insights.comments = comments;
  return insights;
}
