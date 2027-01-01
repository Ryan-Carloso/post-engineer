import { NextResponse } from 'next/server';
import { getOAuthKeys } from '@/lib/oauth/keys';
import {
  decodeAuthorizationCode,
  verifyAuthorizationCode,
  verifyRefreshToken,
  mintAccessToken,
  mintRefreshToken,
  type AuthorizationCodeClaims,
  type OAuthKeyMaterial,
  type RefreshTokenClaims,
} from '@/lib/oauth/tokens';
import { verifyPkceChallenge } from '@/lib/oauth/pkce';
import { clientStillExists } from '@/lib/oauth/resolve-client';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { logger } from '@/lib/logger';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { JSON_BODY_MAX_BYTES, readBoundedForm, readBoundedJson } from '@/lib/request-body';

const ACCESS_TTL_SECONDS = 3600;
const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;

function refreshExpiresAtIso(): string {
  return new Date(Date.now() + REFRESH_TTL_SECONDS * 1000).toISOString();
}

function logStoreError(action: string, error: unknown): void {
  logger.error(`[oauth/token] token store ${action} failed`, error);
}

async function redeemAuthorizationCode(
  code: AuthorizationCodeClaims,
  refresh: RefreshTokenClaims | null,
): Promise<boolean> {
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase.rpc('redeem_mcp_authorization_code', {
    p_code_jti: code.jti,
    p_user_id: code.sub,
    p_client_id: code.clientId,
    p_resource: code.resource,
    p_scope: code.scope,
    p_refresh_jti: refresh === null ? null : refresh.jti,
    p_refresh_expires_at: refreshExpiresAtIso(),
  });
  if (error) throw error;
  return data === true;
}

async function rotateRefreshToken(
  oldClaims: RefreshTokenClaims,
  newClaims: RefreshTokenClaims,
): Promise<boolean> {
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase.rpc('rotate_mcp_refresh_token', {
    p_old_jti: oldClaims.jti,
    p_new_jti: newClaims.jti,
    p_user_id: oldClaims.sub,
    p_client_id: oldClaims.clientId,
    p_resource: oldClaims.resource,
    p_scope: oldClaims.scope,
    p_expires_at: refreshExpiresAtIso(),
  });
  if (error) throw error;
  return data === true;
}

async function claimsFromAuthorizationCode(
  keys: OAuthKeyMaterial,
  code: string,
): Promise<AuthorizationCodeClaims | null> {
  try {
    return await verifyAuthorizationCode(keys, decodeAuthorizationCode(code));
  } catch {
    return null;
  }
}

function invalidGrant(description: string): NextResponse {
  logger.warn('[oauth/token] rejected', { reason: description });
  return NextResponse.json(
    { error: 'invalid_grant', error_description: description },
    { status: 400 },
  );
}

function stringFields(entries: Iterable<[string, unknown]>): Map<string, string> {
  const fields = new Map<string, string>();
  for (const [key, value] of entries) {
    if (typeof value === 'string') fields.set(key, value);
  }
  return fields;
}

function invalidRequest(kind: 'too_large' | 'malformed'): NextResponse {
  return NextResponse.json({ error: 'invalid_request' }, { status: kind === 'too_large' ? 413 : 400 });
}

async function removedClientError(clientId: string): Promise<NextResponse | null> {
  try {
    if (await clientStillExists(clientId, createSupabaseServiceClient())) return null;
  } catch (error) {
    logStoreError('client lookup', error);
    return NextResponse.json({ error: 'server_error' }, { status: 500 });
  }
  return invalidGrant('The client is no longer registered.');
}

async function parseBody(request: Request): Promise<Map<string, string> | NextResponse> {
  const contentType = request.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const body = await readBoundedJson(request, JSON_BODY_MAX_BYTES);
    if (body.kind !== 'parsed') return invalidRequest(body.kind);
    if (typeof body.value !== 'object' || body.value === null || Array.isArray(body.value)) return invalidRequest('malformed');
    return stringFields(Object.entries(body.value));
  }
  const form = await readBoundedForm(request, JSON_BODY_MAX_BYTES);
  return form.kind === 'parsed' ? stringFields(form.value.entries()) : invalidRequest(form.kind);
}

async function exchangeAuthorizationCode(
  keys: OAuthKeyMaterial,
  body: Map<string, string>,
): Promise<NextResponse> {
  const code = body.get('code');
  const redirectUri = body.get('redirect_uri');
  const clientId = body.get('client_id');
  const verifier = body.get('code_verifier');
  if (
    typeof code !== 'string' ||
    typeof redirectUri !== 'string' ||
    typeof clientId !== 'string' ||
    typeof verifier !== 'string'
  ) {
    return invalidGrant('code, redirect_uri, client_id and code_verifier are required.');
  }

  const claims = await claimsFromAuthorizationCode(keys, code);
  if (!claims || claims.clientId !== clientId || claims.redirectUri !== redirectUri) {
    return invalidGrant('Authorization code is invalid or does not match.');
  }
  if (!verifyPkceChallenge(verifier, claims.codeChallenge, 'S256')) {
    return invalidGrant('PKCE verification failed.');
  }
  const removed = await removedClientError(claims.clientId);
  if (removed !== null) return removed;

  let refreshToken: string | null = null;
  let refreshClaims: RefreshTokenClaims | null = null;
  if (claims.scope.split(' ').includes('offline_access')) {
    refreshToken = await mintRefreshToken(keys, {
      sub: claims.sub,
      clientId: claims.clientId,
      scope: claims.scope,
      resource: claims.resource,
    });
    refreshClaims = await verifyRefreshToken(keys, refreshToken).catch(() => null);
    if (!refreshClaims) {
      return NextResponse.json({ error: 'server_error' }, { status: 500 });
    }
  }

  let accepted: boolean;
  try {
    accepted = await redeemAuthorizationCode(claims, refreshClaims);
  } catch (error) {
    logStoreError('code redemption', error);
    return NextResponse.json({ error: 'server_error' }, { status: 500 });
  }
  if (!accepted) {
    return invalidGrant('Authorization code has already been used.');
  }

  const access = await mintAccessToken(keys, {
    sub: claims.sub,
    clientId: claims.clientId,
    scope: claims.scope,
    resource: claims.resource,
  });
  return NextResponse.json({
    access_token: access,
    token_type: 'Bearer',
    expires_in: ACCESS_TTL_SECONDS,
    scope: claims.scope,
    ...(refreshToken === null ? {} : { refresh_token: refreshToken }),
  });
}

async function exchangeRefreshToken(
  keys: OAuthKeyMaterial,
  body: Map<string, string>,
): Promise<NextResponse> {
  const token = body.get('refresh_token');
  const clientId = body.get('client_id');
  if (typeof token !== 'string') {
    return invalidGrant('refresh_token is required.');
  }
  const claims = await verifyRefreshToken(keys, token).catch(() => null);
  if (!claims || (typeof clientId === 'string' && claims.clientId !== clientId)) {
    return invalidGrant('Refresh token is invalid.');
  }
  const removed = await removedClientError(claims.clientId);
  if (removed !== null) return removed;

  const rotated = await mintRefreshToken(keys, {
    sub: claims.sub,
    clientId: claims.clientId,
    scope: claims.scope,
    resource: claims.resource,
  });
  const rotatedClaims = await verifyRefreshToken(keys, rotated).catch(() => null);
  if (!rotatedClaims) {
    return NextResponse.json({ error: 'server_error' }, { status: 500 });
  }

  let rotationAccepted: boolean;
  try {
    rotationAccepted = await rotateRefreshToken(claims, rotatedClaims);
  } catch (error) {
    logStoreError('rotation', error);
    return NextResponse.json({ error: 'server_error' }, { status: 500 });
  }
  if (!rotationAccepted) {
    return invalidGrant('Refresh token has already been used or expired.');
  }

  const access = await mintAccessToken(keys, {
    sub: claims.sub,
    clientId: claims.clientId,
    scope: claims.scope,
    resource: claims.resource,
  });
  return NextResponse.json({
    access_token: access,
    token_type: 'Bearer',
    expires_in: ACCESS_TTL_SECONDS,
    scope: claims.scope,
    refresh_token: rotated,
  });
}

export async function POST(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.oauthToken);
  if (limited) return limited;

  const body = await parseBody(request);
  if (body instanceof NextResponse) return body;

  const grantType = body.get('grant_type');
  const keys = await getOAuthKeys().catch(() => null);
  if (!keys) {
    logger.error('[oauth/token] OAuth signing keys unavailable');
    return NextResponse.json({ error: 'server_error' }, { status: 500 });
  }

  if (grantType === 'authorization_code') return exchangeAuthorizationCode(keys, body);

  if (grantType === 'refresh_token') return exchangeRefreshToken(keys, body);

  return NextResponse.json({ error: 'unsupported_grant_type' }, { status: 400 });
}
