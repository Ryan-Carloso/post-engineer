import 'server-only';

import { redactCredentialFragments } from '@/lib/scrub';
import { scrubSecretValues } from '@/lib/scrub-error-text';

const REQUEST_TIMEOUT_MS = 30_000;

export interface OAuthTokenFields {
  accessToken: string;
  refreshToken: string | undefined;
  expiresInSeconds: number;
  tokenType: string | undefined;
  scope: string | undefined;
  expiresAt: Date;
}

export function timeoutSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
}

export function redactSecrets(value: string, secrets: readonly string[]): string {
  let cleaned = scrubSecretValues(redactCredentialFragments(value));
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 4) {
      cleaned = cleaned.split(secret).join('[redacted]');
    }
  }
  return cleaned.slice(0, 500);
}

function stripHtml(value: string): string {
  let withoutTags = '';
  let cursor = 0;
  while (true) {
    const start = value.indexOf('<', cursor);
    if (start === -1) break;
    const end = value.indexOf('>', start + 1);
    if (end === -1) break;
    withoutTags += `${value.slice(cursor, start)} `;
    cursor = end + 1;
  }
  withoutTags += value.slice(cursor);
  return withoutTags.replace(/\s+/g, ' ').trim();
}

export function parseRetryAfter(response: Response): number | undefined {
  const raw = response.headers.get('retry-after');
  if (raw === null || raw.trim() === '') return undefined;
  const seconds = Number.parseInt(raw.trim(), 10);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(raw);
  if (Number.isFinite(date)) {
    const delta = Math.ceil((date - Date.now()) / 1000);
    return delta > 0 ? delta : 0;
  }
  return undefined;
}

async function readResponseText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

function looksLikeHtml(contentType: string | null, raw: string): boolean {
  if (contentType !== null && contentType.toLowerCase().includes('text/html')) return true;
  const prefix = raw.trimStart().slice(0, 200).toLowerCase();
  return prefix.startsWith('<!doctype html') || prefix.startsWith('<html') || prefix.startsWith('<head') || prefix.startsWith('<body');
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  if (raw.trim() === '') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function recordOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function numberField(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function tokenRequestInit(form: URLSearchParams, signal?: AbortSignal): RequestInit {
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: form.toString(),
    signal,
  };
}

export interface ParseOAuthTokenOptions {
  requireRefreshToken?: boolean;
  requiredScopes?: readonly string[];
  refreshMissingMessage: string;
  scopeMissingMessage: (missing: readonly string[]) => string;
  scopeMissingFail?: (missing: readonly string[], granted: readonly string[]) => never;
  fail: (message: string) => never;
}

export function parseOAuthTokenFields(
  body: Record<string, unknown>,
  label: string,
  request: string,
  options: ParseOAuthTokenOptions,
): OAuthTokenFields {
  const accessToken = stringOf(body.access_token);
  if (accessToken === null) options.fail(`${label} ${request} returned no access token.`);
  const expiresIn = numberField(body.expires_in);
  if (expiresIn === undefined || expiresIn <= 0) {
    options.fail(`${label} ${request} returned an invalid expires_in.`);
  }
  const refreshToken = stringOf(body.refresh_token) ?? undefined;
  if (options.requireRefreshToken === true && refreshToken === undefined) {
    options.fail(options.refreshMissingMessage);
  }
  if (options.requiredScopes !== undefined && options.requiredScopes.length > 0) {
    const scope = stringOf(body.scope);
    const granted = scope === null ? [] : scope.split(/\s+/);
    const missing = options.requiredScopes.filter((required) => !granted.includes(required));
    if (missing.length > 0) {
      if (options.scopeMissingFail !== undefined) options.scopeMissingFail(missing, granted);
      options.fail(options.scopeMissingMessage(missing));
    }
  }
  return {
    accessToken: accessToken as string,
    refreshToken,
    expiresInSeconds: expiresIn as number,
    tokenType: stringOf(body.token_type) ?? undefined,
    scope: stringOf(body.scope) ?? undefined,
    expiresAt: new Date(Date.now() + (expiresIn as number) * 1000),
  };
}

export interface ProviderJsonHandlers {
  fetchResponse: () => Promise<Response>;
  htmlPageError: (status: number) => Error;
  unreadableResponseError: () => Error;
  remoteMessageOf: (body: Record<string, unknown> | null) => string | null;
  throwStageError: (response: Response, body: Record<string, unknown> | null, detail: string | undefined) => never;
}

export async function providerJson(
  secrets: readonly string[],
  handlers: ProviderJsonHandlers,
): Promise<Record<string, unknown>> {
  const response = await handlers.fetchResponse();
  const raw = await readResponseText(response);
  const contentType = response.headers.get('content-type');
  if (looksLikeHtml(contentType, raw)) {
    throw handlers.htmlPageError(response.status >= 400 ? response.status : 502);
  }
  const body = parseJsonObject(raw);
  if (response.ok) {
    if (body === null) throw handlers.unreadableResponseError();
    return body;
  }
  const remote = handlers.remoteMessageOf(body);
  const detail = remote === null ? undefined : redactSecrets(stripHtml(remote), secrets);
  handlers.throwStageError(response, body, detail);
}
