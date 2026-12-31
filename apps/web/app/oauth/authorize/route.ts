import { NextResponse } from 'next/server';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { parseAuthorizeRequest, buildErrorRedirect } from '@/lib/oauth/authorize';
import {
  REDIRECT_URI_NOT_ALLOWED,
  redirectDestination,
  type RedirectDestination,
} from '@/lib/oauth/redirect-uri';
import { getOAuthKeys } from '@/lib/oauth/keys';
import { mintConsentRequest } from '@/lib/oauth/tokens';
import { getIssuer } from '@/lib/oauth/config';
import { logger } from '@/lib/logger';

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

function errorDocument(
  target: string,
  destination: RedirectDestination,
  error: string,
  description: string | undefined,
): NextResponse {
  const detail =
    description === undefined ? '' : ` — ${escapeHtml(description)}`;
  const body = [
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">',
    '<title>Erro na autorização</title></head><body>',
    '<h1>A solicitação de autorização falhou.</h1>',
    `<p><code>${escapeHtml(error)}</code>${detail}</p>`,
    destination.isLocal
      ? '<p>O erro será entregue a um programa neste computador:</p>'
      : '<p>O erro será entregue a este endereço:</p>',
    `<p><strong>${escapeHtml(destination.host)}</strong></p>`,
    '<p>Aplicativo não verificado: o endereço foi informado por ele mesmo. Continue só se você reconhece este endereço.</p>',
    `<p><a href="${escapeHtml(target)}">Continuar para o aplicativo</a></p>`,
    '</body></html>',
  ].join('');
  return new NextResponse(body, {
    status: 400,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export async function GET(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.oauthAuthorize);
  if (limited) return limited;
  const url = new URL(request.url);
  const service = createSupabaseServiceClient();
  const validation = await parseAuthorizeRequest(url, service);

  if (!validation.ok) {
    logger.warn('[oauth/authorize] rejected', {
      error: validation.error,
      reason: validation.description,
    });
    if (validation.redirectUri) {
      const target = buildErrorRedirect(
        validation.redirectUri,
        validation.error,
        validation.state,
        validation.description,
      );
      const destination =
        target === null ? null : redirectDestination(validation.redirectUri);
      if (target === null || destination === null) {
        return NextResponse.json({ error: REDIRECT_URI_NOT_ALLOWED }, { status: 400 });
      }
      return errorDocument(target, destination, validation.error, validation.description);
    }
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    const login = new URL('/login', getIssuer());
    login.searchParams.set('next', `${url.pathname}${url.search}`);
    return NextResponse.redirect(login);
  }

  const keys = await getOAuthKeys();
  const consent = await mintConsentRequest(keys, {
    sub: user.id,
    ...validation.params,
    scope: validation.params.scope.join(' '),
  });
  const consentUrl = new URL('/oauth/consent', getIssuer());
  consentUrl.searchParams.set('request', consent);
  return NextResponse.redirect(consentUrl);
}
