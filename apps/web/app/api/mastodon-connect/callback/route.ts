import type { NextRequest } from 'next/server';

import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { withApiErrorReporting } from '@/lib/api-error-reporting';
import { ERROR_CODES, errorMessage, type ErrorCode } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import {
  MastodonError,
  exchangeMastodonCode,
  fetchMastodonInstance,
  mastodonAccountMetadata,
  mastodonAccountProviderId,
  mastodonHandle,
  normalizeMastodonHost,
  verifyMastodonCredentials,
} from '@/lib/mastodon';
import { consumeOAuthState, type StoredOAuthState } from '@/lib/oauth-connect';
import { sessionUserId } from '@/lib/oauth/session-user';
import { oauthPopupResponse } from '@/lib/oauth-utils';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { upsertSocialAccount } from '@/lib/social-accounts';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const ROUTE = 'GET /api/mastodon-connect/callback';

interface StoredMastodonContext {
  instance: string;
  clientId: string;
  clientSecret: string;
}

function connectErrorCode(error: MastodonError): ErrorCode {
  switch (error.code) {
    case 'registration_disabled':
      return ERROR_CODES.MASTODON_REGISTRATION_DISABLED;
    case 'rate_limited':
      return ERROR_CODES.MASTODON_RATE_LIMITED;
    case 'invalid_host':
    case 'private_host':
    case 'unresolved_host':
    case 'redirect_blocked':
      return ERROR_CODES.MASTODON_HOST_BLOCKED;
    case 'not_mastodon':
    case 'endpoint_unavailable':
    case 'invalid_response':
      return ERROR_CODES.MASTODON_INSTANCE_REJECTED;
    case 'transient':
    case 'media_processing_timeout':
    case 'publish_unknown':
    case 'content_rejected':
    case 'media_not_allowed':
    case 'text_too_long':
      return ERROR_CODES.MASTODON_UNREACHABLE;
    case 'oauth_failed':
    case 'unauthorized':
      return ERROR_CODES.MASTODON_OAUTH_FAILED;
  }
}

function popupError(code: ErrorCode): ReturnType<typeof oauthPopupResponse> {
  return oauthPopupResponse('mastodon-oauth-error', { error: errorMessage(code), code });
}

function readContext(context: Record<string, unknown> | undefined): StoredMastodonContext | null {
  if (context === undefined) return null;
  const instance = context.instance;
  const clientId = context.client_id;
  const clientSecret = context.client_secret;
  if (typeof instance !== 'string' || typeof clientId !== 'string' || typeof clientSecret !== 'string') return null;
  if (instance === '' || clientId === '' || clientSecret === '') return null;
  return { instance, clientId, clientSecret };
}

async function getHandler(request: NextRequest): Promise<ReturnType<typeof oauthPopupResponse>> {
  const limited = await applyRateLimit(request, RATE_LIMITS.mastodonCallback);
  if (limited) return limited;

  const { searchParams } = new URL(request.url);
  const state = searchParams.get('state');
  const code = searchParams.get('code');
  const providerError = searchParams.get('error');

  const userId = await sessionUserId();
  if (userId === null) {
    return popupError(ERROR_CODES.MASTODON_OAUTH_FAILED);
  }
  if (!state) {
    return popupError(ERROR_CODES.MASTODON_OAUTH_FAILED);
  }

  const supabase = createSupabaseServiceClient();
  let stored: StoredOAuthState | null;
  try {
    stored = await consumeOAuthState(supabase, state, userId);
  } catch (error) {
    logger.error('[mastodon-connect/callback] state consumption failed', error);
    await reportProfileFetchFailed('mastodon', 'connect', error, userId);
    return popupError(ERROR_CODES.MASTODON_OAUTH_FAILED);
  }
  if (stored === null || stored.provider !== 'mastodon') {
    await reportProfileFetchFailed('mastodon', 'connect', new Error('MASTODON_OAUTH_STATE_INVALID: state missing or expired'), userId);
    return popupError(ERROR_CODES.MASTODON_OAUTH_FAILED);
  }
  if (providerError) {
    await reportProfileFetchFailed('mastodon', 'connect', new Error(`MASTODON_OAUTH_DENIED: ${providerError}`), userId);
    return popupError(ERROR_CODES.MASTODON_OAUTH_FAILED);
  }
  if (!code) {
    await reportProfileFetchFailed('mastodon', 'connect', new Error('MASTODON_OAUTH_CODE_MISSING: authorization code missing'), userId);
    return popupError(ERROR_CODES.MASTODON_OAUTH_FAILED);
  }

  const context = readContext(stored.context);
  if (context === null || stored.redirectUri === '') {
    await reportProfileFetchFailed('mastodon', 'connect', new Error('MASTODON_OAUTH_CONTEXT_INVALID: stored app credentials missing'), userId);
    return popupError(ERROR_CODES.MASTODON_OAUTH_FAILED);
  }

  let host: string;
  try {
    host = normalizeMastodonHost(context.instance);
  } catch (error) {
    await reportProfileFetchFailed('mastodon', 'connect', error, userId);
    return popupError(ERROR_CODES.MASTODON_HOST_BLOCKED);
  }
  if (host !== context.instance) {
    await reportProfileFetchFailed('mastodon', 'connect', new Error('MASTODON_OAUTH_CONTEXT_INVALID: stored instance is not normalized'), userId);
    return popupError(ERROR_CODES.MASTODON_HOST_BLOCKED);
  }

  try {
    const token = await exchangeMastodonCode({
      host,
      clientId: context.clientId,
      clientSecret: context.clientSecret,
      code,
      redirectUri: stored.redirectUri,
    });
    const profile = await verifyMastodonCredentials(host, token.accessToken);
    const instance = await fetchMastodonInstance(host);
    const providerAccountId = mastodonAccountProviderId(host, profile.id);
    const accountName = mastodonHandle(profile.acct, host);
    const record = await upsertSocialAccount(supabase, {
      userId,
      provider: 'mastodon',
      providerAccountId,
      accountName,
      accountMetadata: {
        ...mastodonAccountMetadata(instance, profile),
        profileSyncedAt: new Date().toISOString(),
      },
      tokens: {
        access_token: token.accessToken,
        token_type: token.tokenType,
      },
      tokenExpiresAt: null,
    });
    reportProfileFetched('mastodon', 'connect', {
      accountName,
      pictureUrl: profile.avatar,
    });
    const now = Date.now();
    return oauthPopupResponse('mastodon-oauth-success', {
      account: {
        provider: 'mastodon',
        recordId: record.id,
        providerAccountId,
        accountName,
        instance: instance.host,
        acct: profile.acct,
        displayName: profile.displayName,
        avatar: profile.avatar,
        profilePictureUrl: profile.avatar ?? undefined,
        connectedAt: now,
        lastUsed: now,
      },
    });
  } catch (error) {
    await reportProfileFetchFailed('mastodon', 'connect', error, userId);
    logger.error('[mastodon-connect/callback] connect failed', error);
    if (error instanceof MastodonError) {
      return popupError(connectErrorCode(error));
    }
    return popupError(ERROR_CODES.MASTODON_OAUTH_FAILED);
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler);
