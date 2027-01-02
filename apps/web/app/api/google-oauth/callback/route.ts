import { NextRequest } from 'next/server';
import {
  upsertSocialAccount,
  touchSocialAccount,
  getSocialAccountTokens,
  type SocialTokenPayload,
} from '@/lib/social-accounts';
import { oauthPopupResponse } from '@/lib/oauth-utils';
import { resolveOAuthCallbackAuth } from '@/lib/oauth-connect';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { sessionUserId } from '@/lib/oauth/session-user';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { logger } from '@/lib/logger';
import { limitSocialCallback } from '@/lib/oauth/social-callback';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { withApiErrorReporting } from '@/lib/api-error-reporting';
import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { YOUTUBE_CHANNEL_NAME_FALLBACK } from '@/lib/providers/registry';
import { resetYouTubeRetentionWindows } from '@/lib/metrics/reset-retention';
import {
  grantedScopesOf,
  isInsufficientScopeError,
  missingYouTubeScopes,
  YOUTUBE_REQUIRED_SCOPES,
  YOUTUBE_SCOPE_NOT_GRANTED_MESSAGE,
  youtubeScopeNotGrantedError,
} from '@/lib/youtube-connect-scope';
import { AccountNotFoundError } from '@/lib/errors';
import {
  createPendingConfirmationState,
  pendingConfirmationRedirect,
  storePendingConfirmation,
} from '@/lib/oauth/pending-confirmation';

interface GoogleTokens {
  access_token?: string | null;
  refresh_token?: string | null;
  token_type?: string | null;
  expiry_date?: number | null;
}

async function resolveYouTubeTokens(
  tokens: GoogleTokens,
  userId: string,
  channelId: string,
): Promise<{ socialToken: SocialTokenPayload; tokenExpiresAt: Date | null }> {
  if (typeof tokens.access_token !== 'string' || tokens.access_token === '') {
    throw new Error('Google did not return an access token. Please try connecting again.');
  }
  const refreshToken =
    typeof tokens.refresh_token === 'string' && tokens.refresh_token !== ''
      ? tokens.refresh_token
      : await existingRefreshToken(userId, channelId);
  const socialToken: SocialTokenPayload = {
    access_token: tokens.access_token,
    token_type: typeof tokens.token_type === 'string' && tokens.token_type !== '' ? tokens.token_type : 'Bearer',
    expiry_date: typeof tokens.expiry_date === 'number' ? tokens.expiry_date : undefined,
  };
  if (refreshToken !== undefined) socialToken.refresh_token = refreshToken;
  return {
    socialToken,
    tokenExpiresAt: typeof tokens.expiry_date === 'number' ? new Date(tokens.expiry_date) : null,
  };
}

async function existingRefreshToken(userId: string, channelId: string): Promise<string | undefined> {
  try {
    const { tokens } = await getSocialAccountTokens(createSupabaseServiceClient(), userId, 'youtube', channelId);
    return typeof tokens.refresh_token === 'string' && tokens.refresh_token !== ''
      ? tokens.refresh_token
      : undefined;
  } catch (error) {
    if (error instanceof AccountNotFoundError) return undefined;
    throw error;
  }
}

async function getHandler(request: NextRequest) {
  const limited = await limitSocialCallback(request, 'youtube-oauth-error', RATE_LIMITS.socialCallback);
  if (limited !== null) return limited;

  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const error = searchParams.get('error');
  const state = searchParams.get('state');

  if (error) {
    return oauthPopupResponse('youtube-oauth-error', { error: `OAuth error: ${error}` });
  }

  if (!code) {
    return oauthPopupResponse('youtube-oauth-error', { error: 'Missing authorization code' });
  }

  const callbackAuth = await resolveOAuthCallbackAuth(
    request,
    state,
    await sessionUserId(),
    () => createSupabaseServiceClient(),
    'youtube'
  );
  if (!callbackAuth.ok) {
    return oauthPopupResponse('youtube-oauth-error', { error: callbackAuth.error });
  }
  const userId = callbackAuth.userId;

  try {
    const { createGoogleOAuth2Client } = await import('@/lib/youtube');
    const { fetchYouTubeChannel } = await import('@/lib/youtube-channel');

    const oauth2Client = await createGoogleOAuth2Client(callbackAuth.redirectUri);
    const { tokens } = await oauth2Client.getToken(code);
    oauth2Client.setCredentials(tokens);

    const grantedScopes = grantedScopesOf(tokens.scope);
    const missingScopes = missingYouTubeScopes(tokens.scope);
    if (missingScopes !== null && missingScopes.length > 0) {
      logger.warn('[youtube-oauth] YouTube permission not granted', {
        user_id: userId,
        grantedScopes,
        missingScopes,
      });
      await reportProfileFetchFailed('youtube', 'connect', youtubeScopeNotGrantedError(missingScopes), userId);
      return oauthPopupResponse('youtube-oauth-error', {
        error: YOUTUBE_SCOPE_NOT_GRANTED_MESSAGE,
      });
    }

    let channel: Awaited<ReturnType<typeof fetchYouTubeChannel>>;
    try {
      channel = await fetchYouTubeChannel(oauth2Client, { mine: true });
    } catch (channelError) {
      if (isInsufficientScopeError(channelError)) {
        logger.warn('[youtube-oauth] YouTube permission not granted', {
          user_id: userId,
          grantedScopes,
          missingScopes: [...YOUTUBE_REQUIRED_SCOPES],
        });
        await reportProfileFetchFailed(
          'youtube',
          'connect',
          youtubeScopeNotGrantedError(YOUTUBE_REQUIRED_SCOPES),
          userId,
        );
        return oauthPopupResponse('youtube-oauth-error', {
          error: YOUTUBE_SCOPE_NOT_GRANTED_MESSAGE,
        });
      }
      logger.error('[youtube-oauth] channel read failed', channelError, { user_id: userId, grantedScopes });
      await reportProfileFetchFailed('youtube', 'connect', channelError, userId);
      return oauthPopupResponse('youtube-oauth-error', {
        error: 'Could not read your YouTube channel. Please try again.',
      });
    }
    if (channel === null) {
      logger.warn('[youtube-oauth] Google account has no YouTube channel', { user_id: userId });
      await reportProfileFetchFailed('youtube', 'connect', new Error('YOUTUBE_NO_CHANNEL: no channel'), userId);
      return oauthPopupResponse('youtube-oauth-error', {
        error: 'This Google account has no YouTube channel. Create one on YouTube, then connect again.',
      });
    }
    reportProfileFetched('youtube', 'connect', { accountName: channel.title, pictureUrl: channel.thumbnail });

    const channelId = channel.id;
    const resolvedTokens = await resolveYouTubeTokens(tokens, userId, channelId);
    const channelName = channel.title ?? YOUTUBE_CHANNEL_NAME_FALLBACK;
    const thumbnail = channel.thumbnail ?? undefined;
    const customUrl = channel.customUrl ?? undefined;
    const statistics = channel.statistics ?? undefined;

    const supabase = await createSupabaseServerClient();

    const account = {
      providerAccountId: channelId,
      accountName: channelName,
      accountMetadata: {
        thumbnail,
        customUrl,
        statistics,
        profileSyncedAt: new Date().toISOString(),
      },
      tokens: resolvedTokens.socialToken,
      tokenExpiresAt: resolvedTokens.tokenExpiresAt,
    };

    if (callbackAuth.viaMcp) {
      const pending = createPendingConfirmationState();
      await storePendingConfirmation(createSupabaseServiceClient(), {
        userId,
        provider: 'youtube',
        state: pending.state,
        accounts: [account],
      });
      return pendingConfirmationRedirect(request.url, 'youtube', pending.state, state);
    }

    await upsertSocialAccount(supabase, { userId, provider: 'youtube', ...account });

    await touchSocialAccount(supabase, userId, 'youtube', channelId);

    await resetYouTubeRetentionWindows(userId, channelId);

    return oauthPopupResponse('youtube-oauth-success', {
      account: {
        channelId,
        channelName,
        thumbnail,
        customUrl,
        statistics,
        provider: 'youtube',
        connectedAt: Date.now(),
        lastUsed: Date.now(),
      },
    });
  } catch (error) {
    await reportProfileFetchFailed('youtube', 'connect', error, userId);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    logger.error('[youtube-oauth] callback failed', error);
    return oauthPopupResponse('youtube-oauth-error', { error: errorMessage });
  }
}

export const GET = withApiErrorReporting('GET /api/google-oauth/callback', getHandler);
