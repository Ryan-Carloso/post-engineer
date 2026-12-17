import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { withCallSignal } from '@/lib/call-signal';
import { KickError } from '@/lib/errors';
import { isJsonRecord, readJsonRecord, readJsonString, type JsonRecord } from '@/lib/json-record';
import { scrubLiveSecrets } from '@/lib/live-scrub';

export const KICK_SCOPES = ['user:read', 'channel:read', 'channel:write', 'streamkey:read'] as const;

const KICK_AUTHORIZE_URL = 'https://id.kick.com/oauth/authorize';
const KICK_TOKEN_URL = 'https://id.kick.com/oauth/token';
const KICK_API_BASE = 'https://api.kick.com/public/v1';
const REQUEST_TIMEOUT_MS = 15_000;

export type KickFetch = typeof fetch;

function requireKickEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') {
    throw new KickError(`KICK_ENV_MISSING: ${name} is not defined`, 500);
  }
  return value;
}

function generateKickCodeVerifier(): string {
  return randomBytes(32).toString('base64url');
}

export function kickCodeChallenge(codeVerifier: string): string {
  return createHash('sha256').update(codeVerifier, 'utf8').digest('base64url');
}

export function buildKickAuthUrl(
  state: string,
  redirectUriOverride?: string,
): { authUrl: string; codeVerifier: string } {
  const codeVerifier = generateKickCodeVerifier();
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: requireKickEnv('KICK_CLIENT_ID'),
    redirect_uri: redirectUriOverride ?? requireKickEnv('KICK_REDIRECT_URI'),
    scope: KICK_SCOPES.join(' '),
    state,
    code_challenge: kickCodeChallenge(codeVerifier),
    code_challenge_method: 'S256',
  });
  return { authUrl: `${KICK_AUTHORIZE_URL}?${params.toString()}`, codeVerifier };
}

export interface KickToken {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number;
  tokenType: string;
  scope: string | null;
}

function describeFailure(body: JsonRecord | null, status: number, secrets: readonly string[]): string {
  const message =
    body === null
      ? null
      : (readJsonString(body, 'message') ??
        readJsonString(body, 'error_description') ??
        readJsonString(body, 'error'));
  return scrubLiveSecrets(message === null ? `status ${status}` : message, secrets);
}

async function kickRequest(
  code: string,
  fetchFn: KickFetch,
  url: string,
  init: RequestInit,
  secrets: readonly string[],
): Promise<JsonRecord | null> {
  const response = await fetchFn(url, { ...init, signal: withCallSignal(undefined, REQUEST_TIMEOUT_MS) });
  const parsed: unknown = await response.json().catch(() => null);
  const body = isJsonRecord(parsed) ? parsed : null;
  if (!response.ok) {
    throw new KickError(`${code}: ${describeFailure(body, response.status, secrets)}`, response.status);
  }
  return body;
}

function readToken(body: JsonRecord | null): KickToken {
  if (body === null) throw new KickError('KICK_TOKEN_FAILED: invalid response body', 502);
  const accessToken = readJsonString(body, 'access_token');
  if (accessToken === null) throw new KickError('KICK_TOKEN_FAILED: missing access_token', 502);
  const expiresIn = body.expires_in;
  return {
    accessToken,
    refreshToken: readJsonString(body, 'refresh_token'),
    expiresIn: typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600,
    tokenType: readJsonString(body, 'token_type') ?? 'Bearer',
    scope: readJsonString(body, 'scope'),
  };
}

async function exchangeToken(params: Record<string, string>, fetchFn: KickFetch): Promise<KickToken> {
  const clientId = requireKickEnv('KICK_CLIENT_ID');
  const clientSecret = requireKickEnv('KICK_CLIENT_SECRET');
  const body = await kickRequest(
    'KICK_TOKEN_FAILED',
    fetchFn,
    KICK_TOKEN_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...params, client_id: clientId, client_secret: clientSecret }).toString(),
    },
    [clientSecret],
  );
  return readToken(body);
}

export async function exchangeKickCode(
  code: string,
  codeVerifier: string,
  redirectUriOverride?: string,
  fetchFn: KickFetch = fetch,
): Promise<KickToken> {
  return exchangeToken(
    {
      grant_type: 'authorization_code',
      code,
      code_verifier: codeVerifier,
      redirect_uri: redirectUriOverride ?? requireKickEnv('KICK_REDIRECT_URI'),
    },
    fetchFn,
  );
}

export async function refreshKickAccessToken(
  refreshToken: string,
  fetchFn: KickFetch = fetch,
): Promise<KickToken> {
  return exchangeToken({ grant_type: 'refresh_token', refresh_token: refreshToken }, fetchFn);
}

function firstDataRecord(body: JsonRecord | null, code: string): JsonRecord {
  if (body === null) throw new KickError(`${code}: invalid response body`, 502);
  const data = body.data;
  if (!Array.isArray(data) || data.length === 0 || !isJsonRecord(data[0])) {
    throw new KickError(`${code}: missing data`, 502);
  }
  return data[0];
}

function bearer(accessToken: string): RequestInit {
  return { headers: { Authorization: `Bearer ${accessToken}` } };
}

export interface KickProfile {
  userId: string;
  name: string | null;
  profilePictureUrl: string | null;
}

export async function fetchKickProfile(
  accessToken: string,
  fetchFn: KickFetch = fetch,
): Promise<KickProfile> {
  const body = await kickRequest('KICK_PROFILE_FAILED', fetchFn, `${KICK_API_BASE}/users`, bearer(accessToken), [
    accessToken,
  ]);
  const user = firstDataRecord(body, 'KICK_PROFILE_FAILED');
  const rawId = user.user_id;
  const userId =
    typeof rawId === 'number' && Number.isFinite(rawId)
      ? String(rawId)
      : readJsonString(user, 'user_id');
  if (userId === null || userId === '0') {
    throw new KickError('KICK_PROFILE_FAILED: missing user_id', 502);
  }
  return {
    userId,
    name: readJsonString(user, 'name'),
    profilePictureUrl: readJsonString(user, 'profile_picture'),
  };
}

export interface KickChannel {
  broadcasterUserId: string | null;
  slug: string | null;
  streamTitle: string | null;
  categoryId: number | null;
  streamUrl: string | null;
  streamKey: string | null;
  isLive: boolean | null;
  viewerCount: number | null;
}

export async function fetchKickChannel(
  accessToken: string,
  fetchFn: KickFetch = fetch,
): Promise<KickChannel> {
  const body = await kickRequest('KICK_CHANNEL_FAILED', fetchFn, `${KICK_API_BASE}/channels`, bearer(accessToken), [
    accessToken,
  ]);
  const channel = firstDataRecord(body, 'KICK_CHANNEL_FAILED');
  const rawBroadcaster = channel.broadcaster_user_id;
  const category = readJsonRecord(channel, 'category');
  const stream = readJsonRecord(channel, 'stream');
  const categoryId = category === null ? null : category.id;
  const viewerCount = stream === null ? null : stream.viewer_count;
  const isLive = stream === null ? null : stream.is_live;
  return {
    broadcasterUserId:
      typeof rawBroadcaster === 'number' && Number.isFinite(rawBroadcaster) ? String(rawBroadcaster) : null,
    slug: readJsonString(channel, 'slug'),
    streamTitle: readJsonString(channel, 'stream_title'),
    categoryId: typeof categoryId === 'number' && Number.isFinite(categoryId) ? categoryId : null,
    streamUrl: stream === null ? null : readJsonString(stream, 'url'),
    streamKey: stream === null ? null : readJsonString(stream, 'key'),
    isLive: typeof isLive === 'boolean' ? isLive : null,
    viewerCount: typeof viewerCount === 'number' && Number.isFinite(viewerCount) ? viewerCount : null,
  };
}

export interface KickChannelUpdate {
  title: string;
  categoryId?: number;
}

export async function updateKickChannel(
  accessToken: string,
  update: KickChannelUpdate,
  fetchFn: KickFetch = fetch,
): Promise<void> {
  const payload: JsonRecord = { stream_title: update.title };
  if (update.categoryId !== undefined) payload.category_id = update.categoryId;
  await kickRequest(
    'KICK_CHANNEL_UPDATE_FAILED',
    fetchFn,
    `${KICK_API_BASE}/channels`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    [accessToken],
  );
}
