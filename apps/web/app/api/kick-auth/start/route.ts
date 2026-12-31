import { NextRequest } from 'next/server';
import { createOAuthState, setOAuthNonceCookie, setKickCodeVerifierCookie } from '@/lib/oauth-utils';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { withApiErrorReporting } from '@/lib/api-error-reporting';
import { authorizationUrlResponse, startSocialOAuth } from '@/lib/oauth/social-start';

const APP = { provider: 'kick' } as const;

async function getHandler(request: NextRequest) {
  return startSocialOAuth(request, RATE_LIMITS.kickOAuthStart, APP, async (redirectUri, userId) => {
    const { buildKickAuthUrl } = await import('@/lib/kick');
    const { state, nonce } = createOAuthState({ provider: 'kick', redirectUri });
    const { authUrl, codeVerifier } = buildKickAuthUrl(state, redirectUri);
    const json = authorizationUrlResponse(authUrl);
    setOAuthNonceCookie(json, nonce, userId);
    setKickCodeVerifierCookie(json, codeVerifier);
    return json;
  });
}

export const GET = withApiErrorReporting('GET /api/kick-auth/start', getHandler);
