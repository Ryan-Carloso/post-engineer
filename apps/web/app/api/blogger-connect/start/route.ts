import { NextRequest } from 'next/server';
import { createOAuthState, setOAuthNonceCookie } from '@/lib/oauth-utils';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { resolveReportingUserId, withApiErrorReporting } from '@/lib/api-error-reporting';
import { authorizationUrlResponse, startSocialOAuth } from '@/lib/oauth/social-start';

const APP = { label: 'Blogger', envPrefix: 'BLOGGER' };

async function getHandler(request: NextRequest) {
  return startSocialOAuth(request, RATE_LIMITS.bloggerOAuthStart, APP, async (redirectUri) => {
    const { buildBloggerAuthorizationUrl } = await import('@/lib/blogger');
    const { state, nonce } = createOAuthState({ provider: 'blogger', redirectUri });
    const json = authorizationUrlResponse(buildBloggerAuthorizationUrl(state, redirectUri));
    setOAuthNonceCookie(json, nonce);
    return json;
  });
}

export const GET = withApiErrorReporting('GET /api/blogger-connect/start', getHandler, { getUserId: resolveReportingUserId });
