import { NextResponse } from 'next/server';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getOAuthKeys } from '@/lib/oauth/keys';
import { encodeAuthorizationCode, verifyConsentRequest, mintAuthorizationCode } from '@/lib/oauth/tokens';
import { clientStillExists } from '@/lib/oauth/resolve-client';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { logger } from '@/lib/logger';
import { clientRedirectUrl, REDIRECT_URI_NOT_ALLOWED } from '@/lib/oauth/redirect-uri';
import { JSON_BODY_MAX_BYTES, bodyTooLargeMessage, readBoundedForm } from '@/lib/request-body';

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

function clientRedirectDocument(url: URL): NextResponse {
  const target = escapeHtml(url.toString());
  const body = [
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">',
    `<meta http-equiv="refresh" content="0;url=${target}">`,
    `<title>Redirecionando</title></head><body><p><a href="${target}">Continuar</a></p></body></html>`,
  ].join('');
  return new NextResponse(body, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function redirectToClient(
  redirectUri: string,
  params: Record<string, string | undefined>,
): NextResponse {
  const url = clientRedirectUrl(redirectUri, params);
  if (url === null) {
    return NextResponse.json({ error: REDIRECT_URI_NOT_ALLOWED }, { status: 400 });
  }
  return clientRedirectDocument(url);
}

async function removedClientError(clientId: string): Promise<NextResponse | null> {
  try {
    if (await clientStillExists(clientId, createSupabaseServiceClient())) return null;
  } catch (error) {
    logger.error('[oauth/approve] client lookup failed', error);
    return NextResponse.json({ error: 'server_error' }, { status: 500 });
  }
  return NextResponse.json({ error: 'Unknown client.' }, { status: 400 });
}

export async function POST(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.oauthApprove);
  if (limited) return limited;
  const body = await readBoundedForm(request, JSON_BODY_MAX_BYTES);
  if (body.kind === 'too_large') {
    return NextResponse.json({ error: bodyTooLargeMessage(JSON_BODY_MAX_BYTES) }, { status: 413 });
  }
  if (body.kind === 'malformed') {
    return NextResponse.json({ error: 'Invalid form body.' }, { status: 400 });
  }
  const form = body.value;

  const token = form.get('request');
  const decision = form.get('decision');
  if (typeof token !== 'string' || token.length === 0) {
    return NextResponse.json({ error: 'Missing consent request.' }, { status: 400 });
  }

  const keys = await getOAuthKeys();
  const claims = await verifyConsentRequest(keys, token).catch(() => null);
  if (!claims) {
    return NextResponse.json({ error: 'Invalid or expired consent request.' }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || user.id !== claims.sub) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  if (decision !== 'approve') {
    return redirectToClient(claims.redirectUri, { error: 'access_denied', state: claims.state });
  }

  const removed = await removedClientError(claims.clientId);
  if (removed !== null) return removed;

  const code = await mintAuthorizationCode(keys, {
    sub: claims.sub,
    clientId: claims.clientId,
    redirectUri: claims.redirectUri,
    scope: claims.scope,
    resource: claims.resource,
    codeChallenge: claims.codeChallenge,
  });
  return redirectToClient(claims.redirectUri, { code: encodeAuthorizationCode(code), state: claims.state });
}
