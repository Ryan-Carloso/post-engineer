import { ThreespeakError } from '@/lib/threespeak-error';
import { withCallSignal } from '@/lib/call-signal';

const THREESPEAK_EMBED_DEFAULT_URL = 'https://embed2.3speak.tv';
const THREESPEAK_FRONTEND_APP = 'post-engineer';

export const THREESPEAK_REQUEST_TIMEOUT_MS = 30_000;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const HIVE_USERNAME_PATTERN = /^[a-z][a-z0-9.-]{1,14}[a-z0-9]$/;
const HIVE_USERNAME_SEPARATORS = /[.-]{2}/;

export function normalizeHiveUsername(username: string): string {
  const normalized = username.trim().toLowerCase();
  if (!HIVE_USERNAME_PATTERN.test(normalized) || HIVE_USERNAME_SEPARATORS.test(normalized)) {
    throw new ThreespeakError('invalid_credentials', 'Invalid Hive username.');
  }
  return normalized;
}

export function readString(body: Record<string, unknown>, key: string): string | null {
  const value = body[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export async function readJsonBody(response: Response): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return {};
  }
  return isRecord(body) ? body : {};
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charAt(end - 1) === '/') end -= 1;
  return value.slice(0, end);
}

export function stripDashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charAt(start) === '-') start += 1;
  while (end > start && value.charAt(end - 1) === '-') end -= 1;
  return value.slice(start, end);
}

function threespeakEmbedBaseUrl(): string {
  const configured = process.env.THREESPEAK_EMBED_API_URL?.trim();
  if (configured === undefined || configured === '') return THREESPEAK_EMBED_DEFAULT_URL;
  return stripTrailingSlashes(configured);
}

const THREESPEAK_DOMAIN = '3speak.tv';

export function trustedThreespeakUploadUrl(value: string, base?: string): string {
  const url = URL.canParse(value, base) ? new URL(value, base) : null;
  const configured = new URL(threespeakEmbedBaseUrl());
  const knownHost = url !== null
    && (url.host === configured.host || url.host === THREESPEAK_DOMAIN || url.host.endsWith(`.${THREESPEAK_DOMAIN}`));
  if (url === null || !knownHost || url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    throw new ThreespeakError('upload_failed', '3Speak returned an upload address outside its service.', { status: 502 });
  }
  return url.toString();
}

async function responseDetail(response: Response, step: string): Promise<string> {
  let body = '';
  try {
    body = (await response.text()).trim();
  } catch {
    body = '';
  }
  const head = `${step} (HTTP ${response.status})`;
  return body === '' ? head : `${head}: ${body.slice(0, 500)}`;
}

function threespeakEmbedApiKey(): string {
  const key = process.env.THREESPEAK_EMBED_API_KEY?.trim();
  if (key === undefined || key === '') {
    throw new ThreespeakError(
      'upload_failed',
      '3Speak uploads are not configured: set THREESPEAK_EMBED_API_KEY.',
      { status: 503 },
    );
  }
  return key;
}

export interface ThreespeakUploadToken {
  token: string;
  uploadUrl: string;
  permlink: string;
  embedUrl: string;
}

export interface ThreespeakRequestOptions {
  fetchFn?: typeof fetch;
  callSignal?: AbortSignal;
  short?: boolean;
}

export async function createThreespeakUploadToken(
  owner: string,
  options: ThreespeakRequestOptions = {},
): Promise<ThreespeakUploadToken> {
  const normalized = normalizeHiveUsername(owner);
  const apiKey = threespeakEmbedApiKey();
  const fetchFn = options.fetchFn ?? fetch;

  let response: Response;
  try {
    response = await fetchFn(`${threespeakEmbedBaseUrl()}/uploads/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey,
      },
      body: JSON.stringify({
        owner: normalized,
        frontend_app: THREESPEAK_FRONTEND_APP,
        short: options.short === true,
      }),
      signal: withCallSignal(options.callSignal, THREESPEAK_REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ThreespeakError('upload_failed', '3Speak upload token request failed.', {
      cause: error,
      detail: errorMessage(error),
    });
  }

  if (!response.ok) {
    throw new ThreespeakError('upload_failed', `3Speak upload token failed (HTTP ${response.status}).`, {
      status: response.status,
      detail: await responseDetail(response, '3Speak upload token failed'),
    });
  }
  const body = await readJsonBody(response);
  const token = readString(body, 'token');
  const uploadUrl = readString(body, 'upload_url');
  const permlink = readString(body, 'permlink');
  const embedUrl = readString(body, 'embed_url');
  if (token === null || uploadUrl === null || permlink === null || embedUrl === null) {
    throw new ThreespeakError('upload_failed', '3Speak upload token response was incomplete.');
  }
  return { token, uploadUrl, permlink, embedUrl };
}

export interface ThreespeakHiveLinkInput {
  embedPermlink: string;
  hiveAuthor: string;
  hivePermlink: string;
  hiveTitle: string;
  hiveBody: string;
  hiveTags: string[];
  signal?: AbortSignal;
}

export async function linkThreespeakHivePost(
  input: ThreespeakHiveLinkInput,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  const apiKey = threespeakEmbedApiKey();
  let response: Response;
  try {
    response = await fetchFn(
      `${threespeakEmbedBaseUrl()}/video/${encodeURIComponent(input.embedPermlink)}/hive`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': apiKey,
        },
        body: JSON.stringify({
          hive_author: input.hiveAuthor,
          hive_permlink: input.hivePermlink,
          hive_title: input.hiveTitle,
          hive_body: input.hiveBody,
          hive_tags: input.hiveTags,
        }),
        signal: withCallSignal(input.signal, THREESPEAK_REQUEST_TIMEOUT_MS),
      },
    );
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ThreespeakError('publish_failed', '3Speak Hive link failed.', {
      cause: error,
      detail: errorMessage(error),
    });
  }
  if (!response.ok) {
    throw new ThreespeakError('publish_failed', `3Speak Hive link failed (HTTP ${response.status}).`, {
      status: response.status,
      detail: await responseDetail(response, '3Speak Hive link failed'),
    });
  }
}
