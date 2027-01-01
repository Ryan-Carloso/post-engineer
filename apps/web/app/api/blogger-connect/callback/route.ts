import { NextRequest, NextResponse } from 'next/server';
import { clearOAuthNonceCookie, oauthPopupResponse } from '@/lib/oauth-utils';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { limitSocialCallback, readSocialCallback } from '@/lib/oauth/social-callback';
import { logger } from '@/lib/logger';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { resolveReportingUserId, withApiErrorReporting } from '@/lib/api-error-reporting';
import { reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { hashOAuthState } from '@/lib/oauth-connect';
import { createBloggerPendingState, storeBloggerPendingSelection } from '@/lib/blogger-pending';
import {
  exchangeBloggerCode,
  fetchBloggerAvatarUrl,
  fetchBloggerUserBlogs,
  type BloggerBlog,
} from '@/lib/blogger';
import { BloggerError } from '@/lib/errors';
import { ERROR_CODES, errorMessage, type ErrorCode } from '@/lib/error-codes';

function errorPopup(code: ErrorCode): NextResponse {
  return oauthPopupResponse('blogger-oauth-error', { error: errorMessage(code), code });
}

function grantedScopesOf(error: BloggerError): string[] {
  const detail = error.detail;
  if (detail === undefined || !detail.startsWith('granted_scopes=')) return [];
  return detail.slice('granted_scopes='.length).split(/\s+/).filter((entry) => entry !== '');
}

async function overlayAvatar(accessToken: string, blogs: BloggerBlog[]): Promise<BloggerBlog[]> {
  if (blogs.every((blog) => blog.avatarUrl !== null)) return blogs;
  try {
    const avatar = await fetchBloggerAvatarUrl(accessToken);
    if (avatar === null) return blogs;
    return blogs.map((blog) => (blog.avatarUrl === null ? { ...blog, avatarUrl: avatar } : blog));
  } catch (error) {
    logger.warn('[blogger-connect/callback] avatar lookup failed', {
      error: error instanceof Error ? error.message : 'unknown',
    });
    return blogs;
  }
}

async function getHandler(request: NextRequest) {
  const limited = await limitSocialCallback(request, 'blogger-oauth-error', RATE_LIMITS.socialCallback);
  if (limited !== null) return limited;

  const callbackAuth = await readSocialCallback(
    request,
    'blogger',
    errorMessage(ERROR_CODES.BLOGGER_AUTHORIZATION_FAILED),
  );
  if (!callbackAuth.ok) {
    return errorPopup(ERROR_CODES.BLOGGER_AUTHORIZATION_FAILED);
  }
  if (callbackAuth.redirectUri === undefined || callbackAuth.redirectUri === '') {
    return errorPopup(ERROR_CODES.BLOGGER_AUTHORIZATION_FAILED);
  }

  let token;
  try {
    token = await exchangeBloggerCode(callbackAuth.code, callbackAuth.redirectUri);
  } catch (error) {
    if (error instanceof BloggerError && error.code === 'insufficient_permissions') {
      logger.warn('[blogger-connect/callback] Blogger permission not granted', {
        user_id: callbackAuth.userId,
        grantedScopes: grantedScopesOf(error),
      });
      await reportProfileFetchFailed('blogger', 'connect', error, callbackAuth.userId);
      return errorPopup(ERROR_CODES.BLOGGER_SCOPE_NOT_GRANTED);
    }
    logger.error('[blogger-connect/callback] token exchange failed', error);
    await reportProfileFetchFailed('blogger', 'connect', error, callbackAuth.userId);
    return errorPopup(ERROR_CODES.BLOGGER_AUTHORIZATION_FAILED);
  }

  let blogs;
  try {
    blogs = await overlayAvatar(token.accessToken, await fetchBloggerUserBlogs(token.accessToken));
  } catch (error) {
    if (error instanceof BloggerError && error.code === 'no_blogs') {
      return errorPopup(ERROR_CODES.BLOGGER_NO_BLOGS);
    }
    logger.error('[blogger-connect/callback] blog listing failed', error);
    await reportProfileFetchFailed('blogger', 'connect', error, callbackAuth.userId);
    return errorPopup(ERROR_CODES.BLOGGER_CONNECT_FAILED);
  }

  const pending = createBloggerPendingState();
  try {
    await storeBloggerPendingSelection(createSupabaseServiceClient(), {
      userId: callbackAuth.userId,
      state: pending.state,
      nonce: pending.nonce,
      redirectUri: callbackAuth.redirectUri,
      token,
      blogs,
    });
  } catch (error) {
    logger.error('[blogger-connect/callback] pending selection store failed', error);
    await reportProfileFetchFailed('blogger', 'connect', error, callbackAuth.userId);
    return errorPopup(ERROR_CODES.BLOGGER_CONNECT_FAILED);
  }

  const originalState = new URL(request.url).searchParams.get('state');
  const target = new URL('/accounts/connect/blogger', request.url);
  target.searchParams.set('state', pending.state);
  if (originalState !== null && originalState !== '') {
    target.searchParams.set('flow', hashOAuthState(originalState));
  }
  const response = NextResponse.redirect(target);
  clearOAuthNonceCookie(response);
  return response;
}

export const GET = withApiErrorReporting('GET /api/blogger-connect/callback', getHandler, { getUserId: resolveReportingUserId });
