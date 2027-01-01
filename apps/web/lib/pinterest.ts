import { PinterestError } from '@/lib/errors';
import { abortError, sleepWithSignal } from '@/lib/async-signal';

export const PINTEREST_TITLE_MAX_CHARS = 100;
export const PINTEREST_DESCRIPTION_MAX_CHARS = 800;

export const PINTEREST_SCOPES = [
  'boards:read',
  'boards:write',
  'pins:read',
  'pins:write',
  'user_accounts:read',
] as const;

const PINTEREST_API = 'https://api.pinterest.com/v5';
const PINTEREST_OAUTH_URL = 'https://www.pinterest.com/oauth/';
const REQUEST_TIMEOUT_MS = 15_000;
export const PINTEREST_UPLOAD_TIMEOUT_MS = 10 * 60_000;
const PINTEREST_MEDIA_MAX_POLLS = 24;
const PINTEREST_MEDIA_POLL_INTERVAL_MS = 5_000;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new PinterestError(`PINTEREST_ENV_MISSING: ${name} is not defined`, 500);
  }
  return value;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOptionalString(body: JsonRecord, key: string): string | null {
  const value = body[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

function readOptionalNumber(body: JsonRecord, key: string): number | null {
  const value = body[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function describeFailure(body: JsonRecord | null, status: number): string {
  const message = body === null ? null : readOptionalString(body, 'message');
  const code = body === null ? null : readOptionalNumber(body, 'code');
  if (message !== null) return code === null ? message : `${code}: ${message}`;
  return `status ${status}`;
}

function failureFields(body: JsonRecord | null): { apiCode?: number; detail?: string } {
  if (body === null) return {};
  const apiCode = readOptionalNumber(body, 'code');
  const detail = readOptionalString(body, 'message');
  return { ...(apiCode === null ? {} : { apiCode }), ...(detail === null ? {} : { detail }) };
}

async function pinterestFetch(code: string, url: string, init: RequestInit = {}): Promise<JsonRecord> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = init.signal === undefined || init.signal === null ? timeout : AbortSignal.any([timeout, init.signal]);
  const response = await fetch(url, { ...init, signal });
  const parsed: unknown = await response.json().catch(() => null);
  const body = isRecord(parsed) ? parsed : null;
  if (!response.ok) {
    throw new PinterestError(`${code}: ${describeFailure(body, response.status)}`, response.status, failureFields(body));
  }
  if (body === null) {
    throw new PinterestError(`${code}: invalid response body`, 502);
  }
  return body;
}

function withSignal(signal: AbortSignal | undefined): RequestInit {
  return signal === undefined ? {} : { signal };
}

function bearer(accessToken: string): RequestInit {
  return { headers: { Authorization: `Bearer ${accessToken}` } };
}

function basicAuthHeader(): string {
  const clientId = requireEnv('PINTEREST_CLIENT_ID');
  const clientSecret = requireEnv('PINTEREST_CLIENT_SECRET');
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

export function buildPinterestAuthorizationUrl(state: string, redirectUriOverride?: string): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: requireEnv('PINTEREST_CLIENT_ID'),
    redirect_uri: redirectUriOverride ?? requireEnv('PINTEREST_REDIRECT_URI'),
    state,
    scope: PINTEREST_SCOPES.join(','),
  });
  return `${PINTEREST_OAUTH_URL}?${params.toString()}`;
}

export interface PinterestToken {
  access_token: string;
  refresh_token: string | null;
  expires_in: number;
  token_type: string;
}

function readToken(body: JsonRecord, code: string): PinterestToken {
  const accessToken = readOptionalString(body, 'access_token');
  if (accessToken === null) throw new PinterestError(`${code}: missing access_token`, 502);
  return {
    access_token: accessToken,
    refresh_token: readOptionalString(body, 'refresh_token'),
    expires_in: readOptionalNumber(body, 'expires_in') ?? 30 * 24 * 60 * 60,
    token_type: readOptionalString(body, 'token_type') ?? 'Bearer',
  };
}

async function exchangeToken(params: Record<string, string>): Promise<PinterestToken> {
  const response = await fetch(`${PINTEREST_API}/oauth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: basicAuthHeader(),
    },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const parsed: unknown = await response.json().catch(() => null);
  const body = isRecord(parsed) ? parsed : null;
  if (!response.ok) {
    throw new PinterestError(`PINTEREST_TOKEN_FAILED: ${describeFailure(body, response.status)}`, response.status);
  }
  if (body === null) throw new PinterestError('PINTEREST_TOKEN_FAILED: invalid response body', 502);
  return readToken(body, 'PINTEREST_TOKEN_FAILED');
}

export async function exchangePinterestCodeForToken(
  code: string,
  redirectUriOverride?: string,
): Promise<PinterestToken> {
  return exchangeToken({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUriOverride ?? requireEnv('PINTEREST_REDIRECT_URI'),
  });
}

export async function refreshPinterestAccessToken(refreshToken: string): Promise<PinterestToken> {
  return exchangeToken({ grant_type: 'refresh_token', refresh_token: refreshToken });
}

export async function refreshPinterestTokenFromPayload(
  tokens: { access_token?: unknown; refresh_token?: unknown },
): Promise<{ accessToken: string; refreshToken?: string; expiresInSeconds: number }> {
  const refreshToken = typeof tokens.refresh_token === 'string' ? tokens.refresh_token : '';
  if (refreshToken === '') {
    throw new PinterestError('PINTEREST_TOKEN_FAILED: refresh token is missing. Reconnect the account.', 401);
  }
  const refreshed = await refreshPinterestAccessToken(refreshToken);
  return {
    accessToken: refreshed.access_token,
    ...(typeof refreshed.refresh_token === 'string' && refreshed.refresh_token !== '' ? { refreshToken: refreshed.refresh_token } : {}),
    expiresInSeconds: refreshed.expires_in,
  };
}

export interface PinterestUserProfile {
  id: string;
  username: string | null;
  profileImage: string | null;
}

export async function fetchPinterestUserProfile(accessToken: string): Promise<PinterestUserProfile> {
  const body = await pinterestFetch(
    'PINTEREST_PROFILE_FAILED',
    `${PINTEREST_API}/user_account`,
    bearer(accessToken),
  );
  const id = readOptionalString(body, 'id');
  if (id === null) throw new PinterestError('PINTEREST_PROFILE_FAILED: missing id', 502);
  return {
    id,
    username: readOptionalString(body, 'username'),
    profileImage: readOptionalString(body, 'profile_image'),
  };
}

export async function fetchPinterestPinMetrics(accessToken: string, pinId: string): Promise<Record<string, unknown>> {
  const body = await pinterestFetch(
    'PINTEREST_PIN_METRICS_FAILED',
    `${PINTEREST_API}/pins/${encodeURIComponent(pinId)}?pin_metrics=true`,
    bearer(accessToken),
  );
  const metrics = isRecord(body.pin_metrics) ? body.pin_metrics : null;
  return metrics !== null && isRecord(metrics.lifetime_metrics) ? metrics.lifetime_metrics : {};
}

export interface PinterestBoard {
  id: string;
  name: string | null;
  description: string | null;
}

export const MAX_BOARD_LIST_PAGES = 5;

export async function fetchPinterestBoards(accessToken: string): Promise<PinterestBoard[]> {
  const boards: PinterestBoard[] = [];
  let bookmark: string | null = null;

  for (let index = 0; index < MAX_BOARD_LIST_PAGES; index += 1) {
    const query = new URLSearchParams({ page_size: '100' });
    if (bookmark !== null) query.set('bookmark', bookmark);
    const body: JsonRecord = await pinterestFetch(
      'PINTEREST_BOARDS_FAILED',
      `${PINTEREST_API}/boards?${query.toString()}`,
      bearer(accessToken),
    );
    const entries: unknown[] = Array.isArray(body.items) ? body.items : [];
    for (const entry of entries) {
      if (!isRecord(entry)) continue;
      const id = readOptionalString(entry, 'id');
      if (id === null) continue;
      boards.push({
        id,
        name: readOptionalString(entry, 'name'),
        description: readOptionalString(entry, 'description'),
      });
    }
    bookmark = readOptionalString(body, 'bookmark');
    if (bookmark === null) break;
  }
  return boards;
}

export async function createPinterestBoard(accessToken: string, name: string): Promise<PinterestBoard> {
  const body = await pinterestFetch('PINTEREST_BOARD_CREATE_FAILED', `${PINTEREST_API}/boards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ name, privacy: 'PUBLIC' }),
  });
  const id = readOptionalString(body, 'id');
  if (id === null) throw new PinterestError('PINTEREST_BOARD_CREATE_FAILED: missing board id', 502);
  const boardName = readOptionalString(body, 'name');
  const description = readOptionalString(body, 'description');
  return { id, name: boardName, description };
}

export interface PublishPinterestVideoInput {
  accessToken: string;
  boardId: string;
  video: Blob;
  filename: string;
  contentType: string;
  title?: string;
  description?: string;
  aiLabel?: boolean;
  coverImageUrl?: string;
  coverImageKeyFrameTime?: number;
  maxPolls?: number;
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
}

export interface PinterestPublishResult {
  pinId: string;
  permalink: string;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function readUploadParameters(body: JsonRecord): { uploadUrl: string; parameters: Record<string, string> } {
  const uploadUrl = readOptionalString(body, 'upload_url');
  const mediaId = readOptionalString(body, 'media_id');
  const parameters = body.upload_parameters;
  if (uploadUrl === null || mediaId === null || !isRecord(parameters)) {
    throw new PinterestError('PINTEREST_MEDIA_FAILED: missing upload_url, media_id or upload_parameters', 502);
  }
  const flat: Record<string, string> = {};
  for (const [key, value] of Object.entries(parameters)) {
    if (typeof value === 'string') flat[key] = value;
  }
  return { uploadUrl, parameters: flat };
}

export async function uploadPinterestVideo(input: PublishPinterestVideoInput): Promise<string> {
  const registered = await pinterestFetch(
    'PINTEREST_MEDIA_FAILED',
    `${PINTEREST_API}/media`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${input.accessToken}` },
      body: JSON.stringify({ media_type: 'video' }),
      ...withSignal(input.signal),
    },
  );
  const mediaId = readOptionalString(registered, 'media_id');
  if (mediaId === null) throw new PinterestError('PINTEREST_MEDIA_FAILED: missing media_id', 502);
  const { uploadUrl, parameters } = readUploadParameters(registered);

  const form = new FormData();
  for (const [key, value] of Object.entries(parameters)) form.append(key, value);
  form.append('file', new File([input.video], input.filename, { type: input.contentType }));
  const uploadController = new AbortController();
  const uploadDeadline = setTimeout(() => uploadController.abort(), PINTEREST_UPLOAD_TIMEOUT_MS);
  let uploaded: Response;
  try {
    uploaded = await fetch(uploadUrl, {
      method: 'POST',
      body: form,
      signal: input.signal === undefined ? uploadController.signal : AbortSignal.any([uploadController.signal, input.signal]),
    });
  } finally {
    clearTimeout(uploadDeadline);
  }
  if (!uploaded.ok) {
    throw new PinterestError(`PINTEREST_UPLOAD_FAILED: status ${uploaded.status}`, uploaded.status);
  }
  return mediaId;
}

type PinterestMediaState = 'processing' | 'ready';

export async function readPinterestMedia(
  accessToken: string,
  mediaId: string,
  signal?: AbortSignal,
): Promise<PinterestMediaState> {
  const media = await pinterestFetch(
    'PINTEREST_MEDIA_FAILED',
    `${PINTEREST_API}/media/${encodeURIComponent(mediaId)}`,
    { ...bearer(accessToken), ...withSignal(signal) },
  );
  const status = readOptionalString(media, 'status');
  if (status === 'succeeded') return 'ready';
  if (status === 'failed') {
    throw new PinterestError('PINTEREST_MEDIA_FAILED: media processing failed', 502, { remoteTerminal: true });
  }
  return 'processing';
}

export async function createPinterestVideoPin(
  input: PublishPinterestVideoInput,
  mediaId: string,
): Promise<PinterestPublishResult> {
  const pinBody: Record<string, unknown> = {
    board_id: input.boardId,
    media_source: { source_type: 'video_id', media_id: mediaId },
  };
  if (typeof input.title === 'string' && input.title !== '') pinBody.title = input.title;
  if (typeof input.description === 'string' && input.description !== '') pinBody.description = input.description;
  if (input.aiLabel === true) pinBody.ai_disclosures = { values: ['SYNTHETIC_PERFORMER'] };
  if (typeof input.coverImageUrl === 'string' && input.coverImageUrl !== '') {
    pinBody.cover_image_url = input.coverImageUrl;
  } else {
    pinBody.cover_image_key_frame_time = input.coverImageKeyFrameTime ?? 0;
  }
  return createPin(input.accessToken, pinBody, input.signal);
}

function throwIfPinterestAborted(signal: AbortSignal | undefined): void {
  if (signal !== undefined && signal.aborted) throw abortError(signal);
}

export async function publishPinterestVideo(
  input: PublishPinterestVideoInput,
): Promise<PinterestPublishResult> {
  const maxPolls = input.maxPolls ?? PINTEREST_MEDIA_MAX_POLLS;
  const sleep = input.sleep ?? defaultSleep;
  const signal = input.signal;
  throwIfPinterestAborted(signal);
  const mediaId = await uploadPinterestVideo(input);
  for (let poll = 0; poll < maxPolls; poll += 1) {
    throwIfPinterestAborted(signal);
    if ((await readPinterestMedia(input.accessToken, mediaId, signal)) === 'ready') break;
    if (poll === maxPolls - 1) {
      throw new PinterestError('PINTEREST_MEDIA_FAILED: media processing timed out', 504);
    }
    await sleepWithSignal(PINTEREST_MEDIA_POLL_INTERVAL_MS, sleep, signal);
  }
  return createPinterestVideoPin(input, mediaId);
}

async function createPin(accessToken: string, pinBody: Record<string, unknown>, signal?: AbortSignal): Promise<PinterestPublishResult> {
  const created = await pinterestFetch(
    'PINTEREST_PUBLISH_FAILED',
    `${PINTEREST_API}/pins`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(pinBody),
      ...withSignal(signal),
    },
  );
  const pinId = readOptionalString(created, 'id');
  if (pinId === null) throw new PinterestError('PINTEREST_PUBLISH_FAILED: missing id', 502);
  return { pinId, permalink: `https://www.pinterest.com/pin/${pinId}/` };
}

export interface PublishPinterestImageInput {
  accessToken: string;
  boardId: string;
  image: Buffer;
  contentType: 'image/jpeg' | 'image/png';
  title?: string;
  description?: string;
  aiLabel?: boolean;
  signal?: AbortSignal;
}

export async function publishPinterestImage(input: PublishPinterestImageInput): Promise<PinterestPublishResult> {
  const pinBody: Record<string, unknown> = {
    board_id: input.boardId,
    media_source: { source_type: 'image_base64', content_type: input.contentType, data: input.image.toString('base64') },
  };
  if (typeof input.title === 'string' && input.title !== '') pinBody.title = input.title;
  if (typeof input.description === 'string' && input.description !== '') pinBody.description = input.description;
  if (input.aiLabel === true) pinBody.ai_disclosures = { values: ['SYNTHETIC_PERFORMER'] };
  return createPin(input.accessToken, pinBody, input.signal);
}
