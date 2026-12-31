import { NextRequest } from 'next/server';
import { createOAuthState, setOAuthNonceCookie } from '@/lib/oauth-utils';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { resolveReportingUserId, withApiErrorReporting } from '@/lib/api-error-reporting';
import { authorizationUrlResponse, startSocialOAuth } from '@/lib/oauth/social-start';

const APP = { provider: 'tumblr' } as const;

async function getHandler(request: NextRequest) {
  return startSocialOAuth(request, RATE_LIMITS.tumblrOAuthStart, APP, async (redirectUri, userId) => {
    const { buildTumblrAuthorizationUrl } = await import('@/lib/tumblr');
    const { state, nonce } = createOAuthState({ provider: 'tumblr', redirectUri });
    const json = authorizationUrlResponse(buildTumblrAuthorizationUrl(state, redirectUri));
    setOAuthNonceCookie(json, nonce, userId);
    return json;
  });
}

export const GET = withApiErrorReporting('GET /api/tumblr-connect/start', getHandler, { getUserId: resolveReportingUserId });
