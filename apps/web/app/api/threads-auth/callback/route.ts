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
} from '@/lib/oauth/pending-confirmation';

async function getHandler(request: NextRequest) {
  const limited = await limitSocialCallback(request, 'threads-oauth-error', RATE_LIMITS.socialCallback);
  if (limited !== null) return limited;

  const callbackAuth = await readSocialCallback(request, 'threads', 'Threads authorization was not completed.');
  if (!callbackAuth.ok) {
    return oauthPopupResponse('threads-oauth-error', { error: callbackAuth.error });
  }
  const code = callbackAuth.code;

  try {
    const { exchangeThreadsCodeForToken, fetchThreadsProfile } = await import('@/lib/threads');
    const token = await exchangeThreadsCodeForToken(code, callbackAuth.redirectUri);
    const profile = await fetchThreadsProfile(token.access_token);
    reportProfileFetched('threads', 'connect', {
      accountName: profile.username,
      pictureUrl: profile.profilePictureUrl,
    });
    const tokenExpiresAt = new Date(Date.now() + token.expires_in * 1000);

    const supabase = await createSupabaseServerClient();
    const { upsertSocialAccount } = await import('@/lib/social-accounts');

    const account = {
      providerAccountId: profile.id,
      accountName: profile.username,
      accountMetadata: {
        profilePictureUrl: profile.profilePictureUrl,
        profileSyncedAt: new Date().toISOString(),
      },
      tokens: {
        access_token: token.access_token,
        token_type: 'bearer',
        expiry_date: tokenExpiresAt.getTime(),
      },
      tokenExpiresAt,
    };

    if (callbackAuth.viaMcp) {
      const pending = createPendingConfirmationState();
      await storePendingConfirmation(createSupabaseServiceClient(), {
        userId: callbackAuth.userId,
        provider: 'threads',
        state: pending.state,
        accounts: [account],
      });
      return pendingConfirmationRedirect(
        request.url,
        'threads',
        pending.state,
        new URL(request.url).searchParams.get('state'),
      );
    }

    await upsertSocialAccount(supabase, { userId: callbackAuth.userId, provider: 'threads', ...account });

    return oauthPopupResponse('threads-oauth-success', {
      account: {
        providerAccountId: profile.id,
        accountName: profile.username,
        provider: 'threads',
        connectedAt: Date.now(),
        lastUsed: Date.now(),
      },
    });
  } catch (connectError) {
    await reportProfileFetchFailed('threads', 'connect', connectError, callbackAuth.userId);
    if (isMetaAppReviewPending(connectError)) {
      logger.warn('[threads-auth/callback] connect unavailable: Meta app review pending', {
        provider: 'threads',
        reason: 'meta_app_review_pending',
      });
      return oauthPopupResponse('threads-oauth-error', { error: metaAppReviewPendingMessage('Threads') });
    }
    logger.error('[threads-auth/callback] connect failed', connectError);
    return oauthPopupResponse('threads-oauth-error', { error: 'Failed to connect the Threads account.' });
  }
}

export const GET = withApiErrorReporting('GET /api/threads-auth/callback', getHandler);
