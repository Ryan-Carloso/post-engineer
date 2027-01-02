import { NextRequest } from 'next/server';
import {
  upsertSocialAccount,
  touchSocialAccount,
} from '@/lib/social-accounts';
import { oauthPopupResponse } from '@/lib/oauth-utils';
import { resolveOAuthCallbackAuth, oauthStateRef } from '@/lib/oauth-connect';
import { logger } from '@/lib/logger';
import { limitSocialCallback } from '@/lib/oauth/social-callback';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { sessionUserId } from '@/lib/oauth/session-user';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { withApiErrorReporting } from '@/lib/api-error-reporting';
import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { INSTAGRAM_USERNAME_FALLBACK } from '@/lib/providers/registry';
import { isMetaAppReviewPending, metaAppReviewPendingMessage } from '@/lib/account-break';
import {
  createPendingConfirmationState,
  pendingConfirmationRedirect,
  storePendingConfirmation,
  type PendingConfirmationAccount,
} from '@/lib/oauth/pending-confirmation';

async function connectFailurePopup(
  err: Error,
  userId: string,
  logId: string,
  stateRef: string,
  stage: string,
  label: string,
): Promise<Response> {
  await reportProfileFetchFailed('instagram', 'connect', err, userId);
  if (isMetaAppReviewPending(err)) {
    logger.warn('[instagram-callback] connect unavailable: Meta app review pending', {
      logId,
      stateRef,
      provider: 'instagram',
      reason: 'meta_app_review_pending',
    });
    return oauthPopupResponse('instagram-oauth-error', { error: metaAppReviewPendingMessage('Instagram') });
  }
  logger.error(`[instagram-callback] ${stage}`, err, { logId, stateRef });
  return oauthPopupResponse('instagram-oauth-error', { error: `${label}: ${err.message}` });
}

async function saveInstagramAccount(input: {
  requestUrl: string;
  state: string | null;
  userId: string;
  viaMcp: boolean;
  logId: string;
  stateRef: string;
  account: PendingConfirmationAccount;
  successAccount: Record<string, unknown>;
}): Promise<Response> {
  if (input.viaMcp) {
    const pending = createPendingConfirmationState();
    await storePendingConfirmation(createSupabaseServiceClient(), {
      userId: input.userId,
      provider: 'instagram',
      state: pending.state,
      accounts: [input.account],
    });
    return pendingConfirmationRedirect(input.requestUrl, 'instagram', pending.state, input.state);
  }
  const supabase = await createSupabaseServerClient();
  await upsertSocialAccount(supabase, { userId: input.userId, provider: 'instagram', ...input.account });
  await touchSocialAccount(supabase, input.userId, 'instagram', input.account.providerAccountId);
  logger.info('[instagram-callback] account persisted', {
    logId: input.logId,
    stateRef: input.stateRef,
    viaMcp: input.viaMcp,
    user_id: input.userId,
    igUserId: input.account.providerAccountId,
    username: input.account.accountName,
  });
  logger.info('[instagram-callback] success', {
    logId: input.logId,
    stateRef: input.stateRef,
    igUserId: input.account.providerAccountId,
    username: input.account.accountName,
  });
  return oauthPopupResponse('instagram-oauth-success', { account: input.successAccount });
}

async function connectInstagram(request: NextRequest) {
  const logId = logger.generateLogId();
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const error = searchParams.get('error');
  const errorDescription = searchParams.get('error_description');
  const state = searchParams.get('state');
  const stateRef = state ? oauthStateRef(state) : 'none';
  logger.info('[instagram-callback] received', {
    logId,
    stateRef,
    hasCode: !!code,
    hasState: !!state,
    hasError: !!error,
  });

  if (error) {
    logger.warn('[instagram-callback] provider error', {
      logId,
      stateRef,
      error,
      errorDescription,
    });
    return oauthPopupResponse('instagram-oauth-error', {
      error: `Instagram OAuth error: ${error}`,
      detail: errorDescription,
    });
  }

  if (!code) {
    return oauthPopupResponse('instagram-oauth-error', {
      error: 'Missing authorization code',
    });
  }

  const callbackAuth = await resolveOAuthCallbackAuth(
    request,
    state,
    await sessionUserId(),
    () => createSupabaseServiceClient(),
    'instagram'
  );
  if (!callbackAuth.ok) {
    logger.warn('[instagram-callback] auth failed', {
      logId,
      stateRef,
      status: callbackAuth.status,
      error: callbackAuth.error,
    });
    return oauthPopupResponse('instagram-oauth-error', { error: callbackAuth.error });
  }
  const userId = callbackAuth.userId;
  logger.info('[instagram-callback] auth ok', {
    logId,
    stateRef,
    viaMcp: callbackAuth.viaMcp,
    user_id: userId,
  });


  let InstagramService: typeof import('@/lib/instagram').InstagramService;
  try {
    const mod = await import('@/lib/instagram');
    InstagramService = mod.InstagramService;
  } catch (importErr) {
    const err = importErr instanceof Error ? importErr : new Error(String(importErr));
    logger.error('[instagram-callback] module import failed', err, { logId, stateRef });
    return oauthPopupResponse('instagram-oauth-error', {
      error: `Failed to import Instagram module: ${err.message}`,
    });
  }

  const allowedRedirectUris = [
    process.env.INSTAGRAM_REDIRECT_URI,
    process.env.INSTAGRAM_REDIRECT_URI_LOCAL,
  ].filter((v): v is string => typeof v === 'string' && v.length > 0);
  const effectiveRedirectUri =
    callbackAuth.redirectUri ?? process.env.INSTAGRAM_REDIRECT_URI;
  if (!effectiveRedirectUri || !allowedRedirectUris.includes(effectiveRedirectUri)) {
    logger.warn('[instagram-callback] redirect URI mismatch', {
      logId,
      stateRef,
      viaMcp: callbackAuth.viaMcp,
      effectiveRedirectUri,
    });
    return oauthPopupResponse('instagram-oauth-error', {
      error:
        'OAuth redirect URI mismatch: the callback URI does not match the value registered in the Meta Developer Dashboard.',
    });
  }

  let instagram: InstanceType<typeof InstagramService>;
  try {
    instagram = new InstagramService(effectiveRedirectUri);
  } catch (constructErr) {
    const err = constructErr instanceof Error ? constructErr : new Error(String(constructErr));
    logger.error('[instagram-callback] service construction failed', err, { logId, stateRef });
    return oauthPopupResponse('instagram-oauth-error', {
      error: `Instagram credentials not configured: ${err.message}`,
    });
  }

  let token: { accessToken: string; expiresIn: number; tokenType: string };
  logger.debug('[instagram-callback] exchanging code for token', {
    logId,
    stateRef,
    viaMcp: callbackAuth.viaMcp,
  });
  try {
    token = await instagram.exchangeCodeForLongLivedToken(code, request.signal);
  } catch (tokenErr) {
    const err = tokenErr instanceof Error ? tokenErr : new Error(String(tokenErr));
    return connectFailurePopup(err, userId, logId, stateRef, 'token exchange failed', 'Failed to obtain Instagram token');
  }

  let profile: Awaited<ReturnType<typeof instagram.getProfile>>;
  try {
    profile = await instagram.getProfile(token.accessToken, request.signal);
    reportProfileFetched('instagram', 'connect', {
      accountName: profile.username === INSTAGRAM_USERNAME_FALLBACK ? null : profile.username,
      pictureUrl: profile.profilePictureUrl ?? null,
    });
    logger.info('[instagram-callback] profile fetched', {
      logId,
      stateRef,
      igUserId: profile.userdId,
      username: profile.username,
    });
  } catch (profileErr) {
    const err = profileErr instanceof Error ? profileErr : new Error(String(profileErr));
    return connectFailurePopup(err, userId, logId, stateRef, 'profile fetch failed', 'Failed to fetch Instagram profile');
  }

  const tokenExpiresAt = new Date(Date.now() + token.expiresIn * 1000);

  try {
    const account: PendingConfirmationAccount = {
      providerAccountId: profile.userdId,
      accountName: profile.username,
      accountMetadata: {
        username: profile.username,
        name: profile.name,
        profilePictureUrl: profile.profilePictureUrl,
        followersCount: profile.followersCount,
        mediaCount: profile.mediaCount,
        profileSyncedAt: new Date().toISOString(),
      },
      tokens: {
        access_token: token.accessToken,
        token_type: token.tokenType,
        expiry_date: tokenExpiresAt.getTime(),
      },
      tokenExpiresAt,
    };

    return await saveInstagramAccount({
      requestUrl: request.url,
      state,
      userId,
      viaMcp: callbackAuth.viaMcp,
      logId,
      stateRef,
      account,
      successAccount: {
        igUserId: profile.userdId,
        username: profile.username,
        name: profile.name,
        profilePictureUrl: profile.profilePictureUrl,
        followersCount: profile.followersCount,
        mediaCount: profile.mediaCount,
        provider: 'instagram',
        connectedAt: Date.now(),
        lastUsed: Date.now(),
      },
    });
  } catch (dbErr) {
    const err = dbErr instanceof Error ? dbErr : new Error(String(dbErr));
    logger.error('[instagram-callback] database save failed', err, {
      logId,
      stateRef,
      user_id: userId,
      igUserId: profile.userdId,
      username: profile.username,
    });
    await reportProfileFetchFailed('instagram', 'connect', err, userId);
    const msg = err.message;
    return oauthPopupResponse('instagram-oauth-error', {
      error: `Failed to save account to database: ${msg}`,
    });
  }
}

async function getHandler(request: NextRequest) {
  const limited = await limitSocialCallback(request, 'instagram-oauth-error', RATE_LIMITS.socialCallback);
  return limited ?? connectInstagram(request);
}

export const GET = withApiErrorReporting('GET /api/instagram-auth/callback', getHandler);
