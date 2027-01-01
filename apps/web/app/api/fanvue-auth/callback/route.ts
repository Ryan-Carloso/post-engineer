import { NextRequest } from 'next/server';
import { oauthPopupResponse } from '@/lib/oauth-utils';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { limitSocialCallback, readSocialCallback } from '@/lib/oauth/social-callback';
import { logger } from '@/lib/logger';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { withApiErrorReporting } from '@/lib/api-error-reporting';
import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import {
  createPendingConfirmationState,
  pendingConfirmationRedirect,
  storePendingConfirmation,
} from '@/lib/oauth/pending-confirmation';

async function getHandler(request: NextRequest) {
  const limited = await limitSocialCallback(request, 'fanvue-oauth-error', RATE_LIMITS.socialCallback);
  if (limited !== null) return limited;

  const callbackAuth = await readSocialCallback(request, 'fanvue', 'Fanvue authorization was not completed.');
  if (!callbackAuth.ok) {
    return oauthPopupResponse('fanvue-oauth-error', { error: callbackAuth.error });
  }
  const code = callbackAuth.code;

  const codeVerifier = callbackAuth.codeVerifier;
  if (codeVerifier === undefined || codeVerifier === '') {
    logger.error('[fanvue-auth/callback] PKCE code verifier missing for this flow');
    await reportProfileFetchFailed('fanvue', 'connect', new Error('FANVUE_PKCE_VERIFIER_MISSING: PKCE code verifier missing'), callbackAuth.userId);
    return oauthPopupResponse('fanvue-oauth-error', { error: 'Fanvue authorization could not be completed. Please try connecting again.' });
  }

  try {
    const { exchangeFanvueCode, fetchFanvueProfile } = await import('@/lib/fanvue');
    const token = await exchangeFanvueCode(code, codeVerifier, callbackAuth.redirectUri);
    const profile = await fetchFanvueProfile(token.access_token);
    const accountName = profile.displayName ?? profile.username;
    reportProfileFetched('fanvue', 'connect', {
      accountName,
      pictureUrl: profile.avatarUrl,
    });

    const tokenExpiresAt = new Date(Date.now() + token.expires_in * 1000);
    const supabase = await createSupabaseServerClient();
    const { upsertSocialAccount } = await import('@/lib/social-accounts');

    const account = {
      providerAccountId: profile.uuid,
      accountName,
      accountMetadata: {
        name: accountName,
        username: profile.username ?? undefined,
        profilePictureUrl: profile.avatarUrl ?? undefined,
        isCreator: profile.isCreator,
        profileSyncedAt: new Date().toISOString(),
      },
      tokens: {
        access_token: token.access_token,
        refresh_token: token.refresh_token ?? undefined,
        token_type: token.token_type,
        expiry_date: tokenExpiresAt.getTime(),
      },
      tokenExpiresAt,
    };

    if (callbackAuth.viaMcp) {
      const pending = createPendingConfirmationState();
      await storePendingConfirmation(createSupabaseServiceClient(), {
        userId: callbackAuth.userId,
        provider: 'fanvue',
        state: pending.state,
        accounts: [account],
      });
      return pendingConfirmationRedirect(
        request.url,
        'fanvue',
        pending.state,
        new URL(request.url).searchParams.get('state'),
      );
    }

    await upsertSocialAccount(supabase, { userId: callbackAuth.userId, provider: 'fanvue', ...account });

    return oauthPopupResponse('fanvue-oauth-success', {
      account: {
        providerAccountId: profile.uuid,
        accountName,
        provider: 'fanvue',
        connectedAt: Date.now(),
        lastUsed: Date.now(),
      },
    });
  } catch (connectError) {
    await reportProfileFetchFailed('fanvue', 'connect', connectError, callbackAuth.userId);
    logger.error('[fanvue-auth/callback] connect failed', connectError);
    return oauthPopupResponse('fanvue-oauth-error', { error: 'Failed to connect the Fanvue account.' });
  }
}

export const GET = withApiErrorReporting('GET /api/fanvue-auth/callback', getHandler);
