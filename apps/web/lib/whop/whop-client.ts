import 'server-only';

import { WHOP_API_BASE, WHOP_API_VERSION_DATE, WHOP_OAUTH_SCOPES, pkceChallenge } from './whop-core';

export interface WhopTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

class WhopApiError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Whop API request failed with status ${status}`);
    this.name = 'WhopApiError';
    this.status = status;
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

async function whopFetch(path: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(path.startsWith('http') ? path : `${WHOP_API_BASE}${path}`, {
    ...init,
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new WhopApiError(response.status);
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
  const payload = await whopFetch('https://api.whop.com/oauth/token', {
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
  });
  return parseTokens(payload);
}

export async function refreshWhopTokens(refreshToken: string, businessId: string): Promise<WhopTokens> {
  const { clientId, clientSecret } = whopConfig();
  const payload = await whopFetch('https://api.whop.com/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      company_id: businessId,
    }),
  });
  return parseTokens(payload);
}

export async function revokeWhopToken(refreshToken: string): Promise<void> {
  const { clientId, clientSecret } = whopConfig();
  await whopFetch('https://api.whop.com/oauth/revoke', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: refreshToken, client_id: clientId, client_secret: clientSecret }),
  });
}

export async function whopApi(
  accessToken: string,
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>,
  idempotencyKey?: string,
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${accessToken}`,
    'Api-Version-Date': WHOP_API_VERSION_DATE,
  };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (idempotencyKey !== undefined) headers['Idempotency-Key'] = idempotencyKey;
  const payload = await whopFetch(path, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return payload !== null && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : {};
}
