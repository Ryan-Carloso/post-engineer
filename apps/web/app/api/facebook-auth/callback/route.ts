import { NextRequest } from 'next/server';
import { oauthPopupResponse } from '@/lib/oauth-utils';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { limitSocialCallback, readSocialCallback } from '@/lib/oauth/social-callback';
import { logger } from '@/lib/logger';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { withApiErrorReporting } from '@/lib/api-error-reporting';
import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { isMetaAppReviewPending, metaAppReviewPendingMessage } from '@/lib/account-break';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import {
  createPendingConfirmationState,
  pendingConfirmationRedirect,
  storePendingConfirmation,
  type PendingConfirmationAccount,
} from '@/lib/oauth/pending-confirmation';

async function getHandler(request: NextRequest) {
  const limited = await limitSocialCallback(request, 'facebook-oauth-error', RATE_LIMITS.socialCallback);
  if (limited !== null) return limited;

  const callbackAuth = await readSocialCallback(request, 'facebook', 'Facebook authorization was not completed.');
  if (!callbackAuth.ok) {
    return oauthPopupResponse('facebook-oauth-error', { error: callbackAuth.error });
  }
  const code = callbackAuth.code;

  try {
    const { exchangeFacebookCodeForToken, fetchFacebookPages } = await import('@/lib/facebook');
    const userToken = await exchangeFacebookCodeForToken(code, callbackAuth.redirectUri);
    const pages = await fetchFacebookPages(userToken.accessToken);
    const tokenExpiresAt =
      userToken.expiresInSeconds === null ? null : new Date(Date.now() + userToken.expiresInSeconds * 1000);
    if (pages.length === 0) {
      await reportProfileFetchFailed('facebook', 'connect', new Error('FACEBOOK_NO_PAGES: no Facebook Pages found'), callbackAuth.userId);
      return oauthPopupResponse('facebook-oauth-error', {
        error: 'No Facebook Pages were found for this account. Create or manage a Page and try again.',
      });
    }
    const supabase = await createSupabaseServerClient();
    const { upsertSocialAccount } = await import('@/lib/social-accounts');

    const accounts: PendingConfirmationAccount[] = [];
    for (const page of pages) {
      reportProfileFetched('facebook', 'connect', {
        accountName: page.name,
        pictureUrl: page.pictureUrl,
      });
      accounts.push({
        providerAccountId: page.id,
        accountName: page.name,
        accountMetadata: {
          name: page.name,
          category: page.category,
          profilePictureUrl: page.pictureUrl,
          followersCount: page.followersCount ?? undefined,
          profileSyncedAt: new Date().toISOString(),
        },
        tokens: {
          access_token: page.pageAccessToken,
          refresh_token: userToken.accessToken,
          token_type: 'bearer',
          ...(tokenExpiresAt === null ? {} : { expiry_date: tokenExpiresAt.getTime() }),
        },
        tokenExpiresAt,
      });
    }

    if (callbackAuth.viaMcp) {
      const pending = createPendingConfirmationState();
      await storePendingConfirmation(createSupabaseServiceClient(), {
        userId: callbackAuth.userId,
        provider: 'facebook',
        state: pending.state,
        accounts,
      });
      return pendingConfirmationRedirect(
        request.url,
        'facebook',
        pending.state,
        new URL(request.url).searchParams.get('state'),
      );
    }

    for (const account of accounts) {
      await upsertSocialAccount(supabase, { userId: callbackAuth.userId, provider: 'facebook', ...account });
    }

    return oauthPopupResponse('facebook-oauth-success', {
      account: {
        pages: pages.map((page) => ({
          providerAccountId: page.id,
          accountName: page.name,
        })),
        provider: 'facebook',
        connectedAt: Date.now(),
        lastUsed: Date.now(),
      },
    });
  } catch (connectError) {
    await reportProfileFetchFailed('facebook', 'connect', connectError, callbackAuth.userId);
    if (isMetaAppReviewPending(connectError)) {
      logger.warn('[facebook-auth/callback] connect unavailable: Meta app review pending', {
        provider: 'facebook',
        reason: 'meta_app_review_pending',
      });
      return oauthPopupResponse('facebook-oauth-error', { error: metaAppReviewPendingMessage('Facebook') });
    }
    logger.error('[facebook-auth/callback] connect failed', connectError);
    return oauthPopupResponse('facebook-oauth-error', { error: 'Failed to connect the Facebook Page.' });
  }
}

export const GET = withApiErrorReporting('GET /api/facebook-auth/callback', getHandler);
