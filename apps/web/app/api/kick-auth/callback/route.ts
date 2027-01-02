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
  const limited = await limitSocialCallback(request, 'kick-oauth-error', RATE_LIMITS.socialCallback);
  if (limited !== null) return limited;

  const callbackAuth = await readSocialCallback(request, 'kick', 'Kick authorization was not completed.');
  if (!callbackAuth.ok) {
    return oauthPopupResponse('kick-oauth-error', { error: callbackAuth.error });
  }
  const code = callbackAuth.code;
  const codeVerifier = callbackAuth.codeVerifier;
  if (codeVerifier === undefined || codeVerifier === '') {
    logger.error('[kick-auth/callback] PKCE code verifier missing for this flow');
    await reportProfileFetchFailed(
      'kick',
      'connect',
      new Error('KICK_PKCE_VERIFIER_MISSING: PKCE code verifier missing'),
      callbackAuth.userId,
    );
    return oauthPopupResponse('kick-oauth-error', {
      error: 'Kick authorization could not be completed. Please try connecting again.',
    });
  }

  try {
    const { exchangeKickCode, fetchKickProfile } = await import('@/lib/kick');
    const token = await exchangeKickCode(code, codeVerifier, callbackAuth.redirectUri);
    const profile = await fetchKickProfile(token.accessToken);
    reportProfileFetched('kick', 'connect', {
      accountName: profile.name,
      pictureUrl: profile.profilePictureUrl,
    });

    const tokenExpiresAt = new Date(Date.now() + token.expiresIn * 1000);
    const supabase = await createSupabaseServerClient();
    const { upsertSocialAccount } = await import('@/lib/social-accounts');

    const account = {
      providerAccountId: profile.userId,
      accountName: profile.name,
      accountMetadata: {
        name: profile.name ?? undefined,
        profilePictureUrl: profile.profilePictureUrl ?? undefined,
        profileSyncedAt: new Date().toISOString(),
      },
      tokens: {
        access_token: token.accessToken,
        refresh_token: token.refreshToken ?? undefined,
        token_type: token.tokenType,
        expiry_date: tokenExpiresAt.getTime(),
      },
      tokenExpiresAt,
    };

    if (callbackAuth.viaMcp) {
      const pending = createPendingConfirmationState();
      await storePendingConfirmation(createSupabaseServiceClient(), {
        userId: callbackAuth.userId,
        provider: 'kick',
        state: pending.state,
        accounts: [account],
      });
      return pendingConfirmationRedirect(
        request.url,
        'kick',
        pending.state,
        new URL(request.url).searchParams.get('state'),
      );
    }

    await upsertSocialAccount(supabase, { userId: callbackAuth.userId, provider: 'kick', ...account });

    return oauthPopupResponse('kick-oauth-success', {
      account: {
        providerAccountId: profile.userId,
        accountName: profile.name,
        provider: 'kick',
        connectedAt: Date.now(),
        lastUsed: Date.now(),
      },
    });
  } catch (connectError) {
    await reportProfileFetchFailed('kick', 'connect', connectError, callbackAuth.userId);
    logger.error('[kick-auth/callback] connect failed', connectError);
    return oauthPopupResponse('kick-oauth-error', { error: 'Failed to connect the Kick account.' });
  }
}

export const GET = withApiErrorReporting('GET /api/kick-auth/callback', getHandler);
