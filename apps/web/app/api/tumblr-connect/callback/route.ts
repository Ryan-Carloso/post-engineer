import { NextRequest, NextResponse } from 'next/server';
import { clearOAuthNonceCookie, oauthPopupResponse } from '@/lib/oauth-utils';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { limitSocialCallback, readSocialCallback } from '@/lib/oauth/social-callback';
import { logger } from '@/lib/logger';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { resolveReportingUserId, withApiErrorReporting } from '@/lib/api-error-reporting';
import { reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { hashOAuthState } from '@/lib/oauth-connect';
import { createTumblrPendingState, storeTumblrPendingSelection } from '@/lib/tumblr-pending';
import { exchangeTumblrCode, fetchTumblrUserBlogs, type TumblrBlog, type TumblrToken } from '@/lib/tumblr';
import { ERROR_CODES, errorMessage, type ErrorCode } from '@/lib/error-codes';

function errorPopup(code: ErrorCode): NextResponse {
  return oauthPopupResponse('tumblr-oauth-error', { error: errorMessage(code), code });
}

async function getHandler(request: NextRequest) {
  const limited = await limitSocialCallback(request, 'tumblr-oauth-error', RATE_LIMITS.socialCallback);
  if (limited !== null) return limited;

  const callbackAuth = await readSocialCallback(
    request,
    'tumblr',
    errorMessage(ERROR_CODES.TUMBLR_AUTHORIZATION_FAILED),
  );
  if (!callbackAuth.ok) {
    return errorPopup(ERROR_CODES.TUMBLR_AUTHORIZATION_FAILED);
  }
  if (callbackAuth.redirectUri === undefined || callbackAuth.redirectUri === '') {
    return errorPopup(ERROR_CODES.TUMBLR_AUTHORIZATION_FAILED);
  }

  let token: TumblrToken;
  try {
    token = await exchangeTumblrCode(callbackAuth.code, callbackAuth.redirectUri);
  } catch (error) {
    logger.error('[tumblr-connect/callback] token exchange failed', error);
    await reportProfileFetchFailed('tumblr', 'connect', error, callbackAuth.userId);
    return errorPopup(ERROR_CODES.TUMBLR_AUTHORIZATION_FAILED);
  }

  let blogs: TumblrBlog[];
  try {
    blogs = await fetchTumblrUserBlogs(token.accessToken);
  } catch (error) {
    logger.error('[tumblr-connect/callback] blog listing failed', error);
    await reportProfileFetchFailed('tumblr', 'connect', error, callbackAuth.userId);
    return errorPopup(ERROR_CODES.TUMBLR_CONNECT_FAILED);
  }

  const pending = createTumblrPendingState();
  try {
    await storeTumblrPendingSelection(createSupabaseServiceClient(), {
      userId: callbackAuth.userId,
      state: pending.state,
      nonce: pending.nonce,
      redirectUri: callbackAuth.redirectUri,
      token,
      blogs,
    });
  } catch (error) {
    logger.error('[tumblr-connect/callback] pending selection store failed', error);
    await reportProfileFetchFailed('tumblr', 'connect', error, callbackAuth.userId);
    return errorPopup(ERROR_CODES.TUMBLR_CONNECT_FAILED);
  }

  const originalState = new URL(request.url).searchParams.get('state');
  const target = new URL('/accounts/connect/tumblr', request.url);
  target.searchParams.set('state', pending.state);
  if (originalState !== null && originalState !== '') {
    target.searchParams.set('flow', hashOAuthState(originalState));
  }
  const response = NextResponse.redirect(target);
  clearOAuthNonceCookie(response);
  return response;
}

export const GET = withApiErrorReporting('GET /api/tumblr-connect/callback', getHandler, { getUserId: resolveReportingUserId });
