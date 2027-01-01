import 'server-only';

import { NextResponse, type NextRequest } from 'next/server';
import { resolveOAuthCallbackAuth } from '@/lib/oauth-connect';
import { oauthPopupResponse } from '@/lib/oauth-utils';
import { sessionUserId } from '@/lib/oauth/session-user';
import { applyRateLimit, type RateLimitProfile } from '@/lib/rate-limit';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

type CallbackProvider = Parameters<typeof resolveOAuthCallbackAuth>[4];

export type SocialCallback =
  | { ok: true; code: string; userId: string; viaMcp: boolean; redirectUri?: string; codeVerifier?: string }
  | { ok: false; error: string };

export async function readSocialCallback(
  request: NextRequest,
  provider: CallbackProvider,
  deniedMessage: string,
): Promise<SocialCallback> {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  if (searchParams.get('error')) return { ok: false, error: deniedMessage };
  if (!code) return { ok: false, error: 'Missing authorization code' };

  const auth = await resolveOAuthCallbackAuth(
    request,
    searchParams.get('state'),
    await sessionUserId(),
    () => createSupabaseServiceClient(),
    provider
  );
  if (!auth.ok) return { ok: false, error: auth.error };
  return { ok: true, code, userId: auth.userId, viaMcp: auth.viaMcp, redirectUri: auth.redirectUri, codeVerifier: auth.codeVerifier };
}

const LIMITED_MESSAGE = 'Too many connection attempts. Wait a minute and try connecting again.';

function limitedPopup(errorType: string, limited: NextResponse): NextResponse {
  const popup = oauthPopupResponse(errorType, { error: LIMITED_MESSAGE });
  const headers = new Headers(popup.headers);
  limited.headers.forEach((value, name) => {
    if (name !== 'content-type') headers.set(name, value);
  });
  return new NextResponse(popup.body, { status: limited.status, headers });
}

export function limitSocialCallback(
  errorType: string,
  profile: RateLimitProfile,
  handler: (request: NextRequest) => Promise<Response>,
): (request: NextRequest) => Promise<Response> {
  return async (request) => {
    const limited = await applyRateLimit(request, profile);
    return limited === null ? handler(request) : limitedPopup(errorType, limited);
  };
}
