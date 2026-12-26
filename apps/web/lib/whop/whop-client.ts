import 'server-only';

import { WHOP_API_BASE, WHOP_API_VERSION_DATE, WHOP_OAUTH_SCOPES, pkceChallenge } from './whop-core';

export interface WhopTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

const MAX_UPSTREAM_DETAIL_CHARS = 500;

const SECRET_FIELD_WORDS = [
  'token',
  'secret',
  'password',
  'passwd',
  'authorization',
  'code_verifier',
  'credential',
  'api_key',
  'api-key',
  'private_key',
  'private-key',
];

function isSecretFieldName(name: string): boolean {
  const normalized = name.toLowerCase();
  return SECRET_FIELD_WORDS.some((word) => normalized.includes(word));
}

function redactUpstreamText(text: string): string {
  const withoutBearer = text.replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]');
  const quotedPairsRedacted = withoutBearer.replace(/"([\w-]+)"\s*:\s*"[^"]*"/g, (match, key: string) =>
    isSecretFieldName(key) ? `"${key}": "[redacted]"` : match,
  );
  const barePairsRedacted = quotedPairsRedacted.replace(/\b([\w-]+)=[^\s,;&"']+/g, (match, key: string) =>
    isSecretFieldName(key) ? `${key}=[redacted]` : match,
  );
  return barePairsRedacted.replace(/\b([\w-]+):\s+[^\s,;&"']+/g, (match, key: string) =>
    isSecretFieldName(key) ? `${key}: [redacted]` : match,
  );
}

function redactUpstreamValue(value: unknown): unknown {
  if (typeof value === 'string') return redactUpstreamText(value);
  if (Array.isArray(value)) return value.map((item) => redactUpstreamValue(item));
  if (typeof value === 'object' && value !== null) {
    const redacted: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      redacted[key] = isSecretFieldName(key) ? '[redacted]' : redactUpstreamValue(item);
    }
    return redacted;
  }
  return value;
}

function truncateDetail(detail: string): string {
  return detail.length > MAX_UPSTREAM_DETAIL_CHARS ? detail.slice(0, MAX_UPSTREAM_DETAIL_CHARS) : detail;
}

export function sanitizeWhopUpstreamBody(rawBody: string): string | null {
  const text = rawBody.trim();
  if (text === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return truncateDetail(redactUpstreamText(text));
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return truncateDetail(redactUpstreamText(text));
  }
  const record = parsed as Record<string, unknown>;
  const preferred: string[] = [];
  const pushField = (value: unknown) => {
    if (typeof value === 'string' && value.trim() !== '') preferred.push(redactUpstreamText(value));
    else if (typeof value === 'number') preferred.push(String(value));
  };
  const errorField = record.error;
  if (typeof errorField === 'object' && errorField !== null && !Array.isArray(errorField)) {
    const nested = errorField as Record<string, unknown>;
    for (const key of ['code', 'error', 'error_description', 'message', 'detail']) pushField(nested[key]);
  } else {
    pushField(errorField);
  }
  for (const key of ['error_description', 'code', 'message', 'detail']) pushField(record[key]);
  if (preferred.length > 0) return truncateDetail(preferred.join(': '));
  return truncateDetail(JSON.stringify(redactUpstreamValue(record)));
}

export interface WhopApiErrorContext {
  step: string;
  businessId?: string;
  operation: string;
}

export class WhopApiError extends Error {
  readonly status: number;
  readonly step: string;
  readonly businessId: string | null;
  readonly operation: string;
  readonly upstreamDetail: string | null;

  constructor(status: number, context: WhopApiErrorContext, upstreamDetail: string | null) {
    const parts = [`step: ${context.step}`, `operation: ${context.operation}`];
    if (context.businessId !== undefined) parts.push(`business_id: ${context.businessId}`);
    const detailSuffix = upstreamDetail === null ? '' : `: ${upstreamDetail}`;
    super(`Whop API request failed with status ${status} (${parts.join(', ')})${detailSuffix}`);
    this.name = 'WhopApiError';
    this.status = status;
    this.step = context.step;
    this.businessId = context.businessId ?? null;
    this.operation = context.operation;
    this.upstreamDetail = upstreamDetail;
  }
}

function credentialPresent(value: string | undefined): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

export function isWhopConfigured(): boolean {
  return (
    credentialPresent(process.env.WHOP_CLIENT_ID) &&
    credentialPresent(process.env.WHOP_CLIENT_SECRET) &&
    credentialPresent(process.env.WHOP_WEBHOOK_SECRET)
  );
}

export function whopConfig(): { clientId: string; clientSecret: string; webhookSecret: string } {
  const clientId = process.env.WHOP_CLIENT_ID;
  const clientSecret = process.env.WHOP_CLIENT_SECRET;
  const webhookSecret = process.env.WHOP_WEBHOOK_SECRET;
  if (!credentialPresent(clientId) || !credentialPresent(clientSecret) || !credentialPresent(webhookSecret)) {
    throw new Error('Whop is not configured: WHOP_CLIENT_ID, WHOP_CLIENT_SECRET and WHOP_WEBHOOK_SECRET are required');
  }
  return { clientId, clientSecret, webhookSecret };
}

function whopRedirectUri(): string {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!appUrl) throw new Error('NEXT_PUBLIC_APP_URL is not defined');
  return `${appUrl.replace(/\/$/, '')}/api/whop-auth/callback`;
}

export function buildWhopAuthorizeUrl(input: {
  businessId: string;
  state: string;
  codeVerifier: string;
}): string {
  const { clientId } = whopConfig();
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: whopRedirectUri(),
    scope: WHOP_OAUTH_SCOPES.join(' '),
    state: input.state,
    nonce: input.state,
    company_id: input.businessId,
    code_challenge: pkceChallenge(input.codeVerifier),
    code_challenge_method: 'S256',
  });
  return `https://api.whop.com/oauth/authorize?${params.toString()}`;
}

interface WhopFetchContext {
  step: string;
  businessId?: string;
}

async function whopFetch(path: string, init: RequestInit, context: WhopFetchContext): Promise<unknown> {
  const response = await fetch(path.startsWith('http') ? path : `${WHOP_API_BASE}${path}`, {
    ...init,
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    const rawBody = await response.text().catch(() => '');
    throw new WhopApiError(
      response.status,
      { step: context.step, businessId: context.businessId, operation: `${init.method ?? 'GET'} ${path}` },
      sanitizeWhopUpstreamBody(rawBody),
    );
  }
  const text = await response.text();
  return text === '' ? null : (JSON.parse(text) as unknown);
}

function parseTokens(payload: unknown): WhopTokens {
  const record = payload as Record<string, unknown>;
  const accessToken = record.access_token;
  const refreshToken = record.refresh_token;
  const expiresIn = record.expires_in;
  if (typeof accessToken !== 'string' || typeof refreshToken !== 'string') {
    throw new Error('Whop token response did not include tokens');
  }
  const ttlSeconds = typeof expiresIn === 'number' && expiresIn > 0 ? expiresIn : 3600;
  return { accessToken, refreshToken, expiresAt: Date.now() + ttlSeconds * 1000 };
}

export async function exchangeWhopCode(code: string, codeVerifier: string, businessId: string): Promise<WhopTokens> {
  const { clientId, clientSecret } = whopConfig();
  const payload = await whopFetch(
    'https://api.whop.com/oauth/token',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code,
        redirect_uri: whopRedirectUri(),
        client_id: clientId,
        client_secret: clientSecret,
        code_verifier: codeVerifier,
        company_id: businessId,
      }),
    },
    { step: 'token_exchange', businessId },
  );
  return parseTokens(payload);
}

export async function refreshWhopTokens(refreshToken: string, businessId: string): Promise<WhopTokens> {
  const { clientId, clientSecret } = whopConfig();
  const payload = await whopFetch(
    'https://api.whop.com/oauth/token',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
        company_id: businessId,
      }),
    },
    { step: 'token_refresh', businessId },
  );
  return parseTokens(payload);
}

export async function revokeWhopToken(refreshToken: string): Promise<void> {
  const { clientId, clientSecret } = whopConfig();
  await whopFetch(
    'https://api.whop.com/oauth/revoke',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: refreshToken, client_id: clientId, client_secret: clientSecret }),
    },
    { step: 'token_revoke' },
  );
}

export async function whopApi(
  accessToken: string,
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>,
  idempotencyKey?: string,
  context?: { step?: string; businessId?: string },
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${accessToken}`,
    'Api-Version-Date': WHOP_API_VERSION_DATE,
  };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (idempotencyKey !== undefined) headers['Idempotency-Key'] = idempotencyKey;
  const payload = await whopFetch(
    path,
    {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    { step: context?.step ?? 'whop_api', businessId: context?.businessId },
  );
  return payload !== null && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : {};
}
