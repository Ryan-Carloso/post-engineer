import { withCallSignal } from '@/lib/call-signal';
import { FacebookError } from '@/lib/errors';
import { readMetaErrorCode, readMetaErrorSubcode } from '@/lib/meta-error-code';

export const FACEBOOK_API_VERSION = 'v23.0';
export const FACEBOOK_GRAPH_ORIGIN = 'https://graph.facebook.com';
export const FACEBOOK_GRAPH = `${FACEBOOK_GRAPH_ORIGIN}/${FACEBOOK_API_VERSION}`;
export const FACEBOOK_GRAPH_VIDEO = `https://graph-video.facebook.com/${FACEBOOK_API_VERSION}`;
const REQUEST_TIMEOUT_MS = 15_000;

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new FacebookError(`FACEBOOK_ENV_MISSING: ${name} is not defined`, 500);
  }
  return value;
}

export type JsonRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readRecord(body: JsonRecord, key: string): JsonRecord | null {
  const value = body[key];
  return isRecord(value) ? value : null;
}

export function readOptionalString(body: JsonRecord, key: string): string | null {
  const value = body[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

export function readOptionalCount(body: JsonRecord, key: string): number | null {
  const value = body[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function describeFailure(body: JsonRecord | null, status: number): string {
  const error = body === null ? null : readRecord(body, 'error');
  const message = error === null ? null : readOptionalString(error, 'message');
  return message ?? `status ${status}`;
}

export async function facebookFetch(code: string, url: string, init: RequestInit = {}): Promise<JsonRecord> {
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

export function bearer(accessToken: string): RequestInit {
  return { headers: { Authorization: `Bearer ${accessToken}` } };
}

export function callInit(init: RequestInit, signal: AbortSignal | undefined): RequestInit {
  return signal === undefined ? init : { ...init, signal };
}

export function formPost(params: Record<string, string>, accessToken?: string): RequestInit {
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(accessToken === undefined ? {} : { Authorization: `Bearer ${accessToken}` }),
    },
    body: new URLSearchParams(params).toString(),
  };
}

export function graphUrl(path: string, params: Record<string, string> = {}): string {
  const query = new URLSearchParams(params).toString();
  const suffix = query === '' ? '' : '?' + query;
  return `${FACEBOOK_GRAPH}/${path}${suffix}`;
}

export function requireAccessToken(code: string, body: JsonRecord): string {
  const token = readOptionalString(body, 'access_token');
  if (token === null) throw new FacebookError(`${code}: missing access_token`, 502);
  return token;
}

