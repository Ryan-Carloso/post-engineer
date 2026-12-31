import 'server-only';

import crypto from 'crypto';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import type { OAuthProvider } from '@/lib/providers/registry';
import { isOAuthProvider } from '@/lib/providers/registry';
import { secretsMatch } from '@/lib/secrets';
import { createOAuthNonceBinding, verifyOAuthNonceBinding } from '@/lib/token-crypto';

const OAUTH_NONCE_COOKIE = 'oauth_state_nonce';

const FANVUE_CODE_VERIFIER_COOKIE = 'fanvue_code_verifier';
const KICK_CODE_VERIFIER_COOKIE = 'kick_code_verifier';

const OAUTH_NONCE_MAX_AGE = 600;

const OAUTH_POPUP_RESULT_STORAGE_KEY = 'post-engineer.oauth-popup-result';

export interface OAuthStatePayload {
  provider: OAuthProvider;
  nonce?: string;
  redirectUri?: string;
}

export function createOAuthState(
  base: Omit<OAuthStatePayload, 'nonce'>
): { state: string; nonce: string } {
  const nonce = crypto.randomBytes(16).toString('hex');
  const state = Buffer.from(
    JSON.stringify({ ...base, nonce }),
    'utf-8'
  ).toString('base64url');
  return { state, nonce };
}

export function setOAuthNonceCookie(response: NextResponse, nonce: string, userId: string): void {
  response.cookies.set({
    name: OAUTH_NONCE_COOKIE,
    value: `${userId}.${nonce}.${createOAuthNonceBinding(userId, nonce)}`,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: OAUTH_NONCE_MAX_AGE,
  });
}

export function setFanvueCodeVerifierCookie(response: NextResponse, codeVerifier: string): void {
  response.cookies.set({
    name: FANVUE_CODE_VERIFIER_COOKIE,
    value: codeVerifier,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: OAUTH_NONCE_MAX_AGE,
  });
}

export function setKickCodeVerifierCookie(response: NextResponse, codeVerifier: string): void {
  response.cookies.set({
    name: KICK_CODE_VERIFIER_COOKIE,
    value: codeVerifier,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: OAUTH_NONCE_MAX_AGE,
  });
}

export function getKickCodeVerifier(request: NextRequest): string | null {
  const value = request.cookies.get(KICK_CODE_VERIFIER_COOKIE)?.value;
  return value !== undefined && value !== '' ? value : null;
}

function clearKickCodeVerifierCookie(response: NextResponse): void {
  response.cookies.set({
    name: KICK_CODE_VERIFIER_COOKIE,
    value: '',
    httpOnly: true,
    path: '/',
    maxAge: 0,
  });
}

export function getFanvueCodeVerifier(request: NextRequest): string | null {
  const value = request.cookies.get(FANVUE_CODE_VERIFIER_COOKIE)?.value;
  return value !== undefined && value !== '' ? value : null;
}

function clearFanvueCodeVerifierCookie(response: NextResponse): void {
  response.cookies.set({
    name: FANVUE_CODE_VERIFIER_COOKIE,
    value: '',
    httpOnly: true,
    path: '/',
    maxAge: 0,
  });
}

export function clearOAuthNonceCookie(response: NextResponse): void {
  response.cookies.set({
    name: OAUTH_NONCE_COOKIE,
    value: '',
    httpOnly: true,
    path: '/',
    maxAge: 0,
  });
}

export function verifyOAuthNonce(
  request: NextRequest,
  statePayload: OAuthStatePayload | null,
  sessionUserId: string | null
): boolean {
  const cookieValue = request.cookies.get(OAUTH_NONCE_COOKIE)?.value;
  const stateNonce = statePayload?.nonce;

  if (!cookieValue || !stateNonce || sessionUserId === null || sessionUserId === '') return false;

  const parts = cookieValue.split('.');
  if (parts.length !== 3) return false;
  const [boundUserId, boundNonce, signature] = parts;
  if (boundUserId === undefined || boundNonce === undefined || signature === undefined) return false;

  let bindingValid: boolean;
  try {
    bindingValid = verifyOAuthNonceBinding(boundUserId, boundNonce, signature);
  } catch {
    return false;
  }

  return (
    bindingValid &&
    secretsMatch(boundUserId, sessionUserId) &&
    secretsMatch(boundNonce, stateNonce)
  );
}

export function clearOAuthFlowCookies(response: NextResponse): void {
  clearOAuthNonceCookie(response);
  clearFanvueCodeVerifierCookie(response);
  clearKickCodeVerifierCookie(response);
}

export function decodeOAuthState(state: string | null): OAuthStatePayload | null {
  if (!state) return null;
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(state, 'base64url').toString('utf-8')
    );
    if (typeof parsed !== 'object' || parsed === null) return null;
    const payload = parsed as Partial<OAuthStatePayload>;
    if (!isOAuthProvider(payload.provider)) {
      return null;
    }
    return {
      provider: payload.provider,
      nonce: typeof payload.nonce === 'string' ? payload.nonce : undefined,
      redirectUri: typeof payload.redirectUri === 'string' ? payload.redirectUri : undefined,
    };
  } catch {
    return null;
  }
}

export function isLocalHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

export function oauthRedirectEnvName(
  request: NextRequest,
  localEnvName: string,
  productionEnvName: string,
): string {
  return process.env.NODE_ENV === 'production'
    ? productionEnvName
    : isLocalHostname(new URL(request.url).hostname)
      ? localEnvName
      : productionEnvName;
}

export function resolveOAuthRedirectUri(
  request: NextRequest,
  localEnvName: string,
  productionEnvName: string,
): string {
  const envName = oauthRedirectEnvName(request, localEnvName, productionEnvName);
  const redirectUri = process.env[envName];
  if (!redirectUri) {
    throw new Error(`${envName} environment variable is required for OAuth`);
  }
  return redirectUri;
}

export function oauthPopupResponse(
  messageType: string,
  data: Record<string, unknown>
): NextResponse {
  const payload = JSON.stringify({ type: messageType, ...data }).replace(
    /</g,
    '\\u003c'
  );
  const html = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <title>Conectando...</title>
    <style>
      body { font-family: system-ui, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #fafafa; color: #171717; }
      .card { text-align: center; padding: 24px; }
      .spinner { width: 40px; height: 40px; margin: 0 auto 16px; border: 4px solid #e5e5e5; border-top-color: #dc2626; border-radius: 50%; animation: spin 0.8s linear infinite; }
      @keyframes spin { to { transform: rotate(360deg); } }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="spinner"></div>
      <p>Finishing connection...</p>
    </div>
    <script>
      var payload = ${payload};
      if (window.opener) {
        window.opener.postMessage(payload, window.location.origin);
      }
      (async function () {
        var flowId = null;
        try {
          var state = new URLSearchParams(window.location.search).get('state');
          if (state && window.crypto && window.crypto.subtle) {
            var digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(state));
            flowId = Array.from(new Uint8Array(digest), function (byte) {
              return byte.toString(16).padStart(2, '0');
            }).join('');
          }
        } catch (flowIdError) {
          console.warn('OAuth popup flow id could not be derived', flowIdError);
        }
        try {
          window.localStorage.setItem('${OAUTH_POPUP_RESULT_STORAGE_KEY}', JSON.stringify({ at: Date.now(), flowId: flowId, payload: payload }));
        } catch (storageError) {
          console.warn('OAuth popup result could not be stored', storageError);
        }
        window.close();
      })();
    </script>
  </body>
</html>`;

  const response = new NextResponse(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });

  clearOAuthFlowCookies(response);

  return response;
}
