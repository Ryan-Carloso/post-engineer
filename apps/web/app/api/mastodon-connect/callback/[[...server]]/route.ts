import { NextResponse, type NextRequest } from 'next/server';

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
  type MastodonErrorCode,
} from '@/lib/mastodon';
import { consumeOAuthState, type StoredOAuthState } from '@/lib/oauth-connect';
import { cameFromMastodonServer } from '@/lib/oauth/mastodon-callback-server';
import {
  createPendingConfirmationState,
  pendingConfirmationRedirect,
  storePendingConfirmation,
} from '@/lib/oauth/pending-confirmation';
import { sessionUserId } from '@/lib/oauth/session-user';
import { oauthPopupResponse } from '@/lib/oauth-utils';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { upsertSocialAccount } from '@/lib/social-accounts';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const ROUTE = 'GET /api/mastodon-connect/callback/[[...server]]';

interface StoredMastodonContext {
  instance: string;
  clientId: string;
  clientSecret: string;
  startedVia?: string;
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

const REPORTED_CONNECT_FAILURES: ReadonlySet<MastodonErrorCode> = new Set([
  'rate_limited',
  'transient',
  'media_processing_timeout',
  'publish_unknown',
  'content_rejected',
  'media_not_allowed',
  'text_too_long',
]);

function shouldReportConnectFailure(error: unknown): boolean {
  if (!(error instanceof MastodonError)) return true;
  return REPORTED_CONNECT_FAILURES.has(error.code);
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
  const startedVia = context.startedVia;
  return {
    instance,
    clientId,
    clientSecret,
    ...(startedVia === 'web' || startedVia === 'link' ? { startedVia } : {}),
  };
}

function storedHost(context: StoredMastodonContext): string | null {
  try {
    return normalizeMastodonHost(context.instance) === context.instance ? context.instance : null;
  } catch {
    return null;
  }
}

interface MastodonSaveInput {
  supabase: ReturnType<typeof createSupabaseServiceClient>;
  userId: string;
  startedViaWeb: boolean;
  requestUrl: string;
  state: string | null;
  providerAccountId: string;
  accountName: string;
  account: {
    providerAccountId: string;
    accountName: string;
    accountMetadata: Record<string, unknown>;
    tokens: { access_token: string; token_type: string };
    tokenExpiresAt: null;
  };
  profile: { acct: string; displayName: string; avatar: string | null };
  instanceHost: string;
}

async function saveMastodonAccount(input: MastodonSaveInput): Promise<ReturnType<typeof oauthPopupResponse> | NextResponse> {
  if (!input.startedViaWeb) {
    reportProfileFetched('mastodon', 'connect', {
      accountName: input.accountName,
      pictureUrl: input.profile.avatar,
    });
    const pending = createPendingConfirmationState();
    await storePendingConfirmation(input.supabase, {
      userId: input.userId,
      provider: 'mastodon',
      state: pending.state,
      accounts: [input.account],
    });
    return pendingConfirmationRedirect(input.requestUrl, 'mastodon', pending.state, input.state);
  }
  const record = await upsertSocialAccount(input.supabase, {
    userId: input.userId,
    provider: 'mastodon',
    ...input.account,
  });
  reportProfileFetched('mastodon', 'connect', {
    accountName: input.accountName,
    pictureUrl: input.profile.avatar,
  });
  const now = Date.now();
  return oauthPopupResponse('mastodon-oauth-success', {
    account: {
      provider: 'mastodon',
      recordId: record.id,
      providerAccountId: input.providerAccountId,
      accountName: input.accountName,
      instance: input.instanceHost,
      acct: input.profile.acct,
      displayName: input.profile.displayName,
      avatar: input.profile.avatar,
      profilePictureUrl: input.profile.avatar ?? undefined,
      connectedAt: now,
      lastUsed: now,
    },
  });
}

async function getHandler(request: NextRequest): Promise<ReturnType<typeof oauthPopupResponse> | NextResponse> {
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
  if (providerError) {
    return popupError(ERROR_CODES.MASTODON_OAUTH_FAILED);
  }
  if (!code) {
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
    return popupError(ERROR_CODES.MASTODON_OAUTH_FAILED);
  }

  const context = readContext(stored.context);
  if (context === null || stored.redirectUri === '') {
    return popupError(ERROR_CODES.MASTODON_OAUTH_FAILED);
  }

  const host = storedHost(context);
  if (host === null) {
    return popupError(ERROR_CODES.MASTODON_HOST_BLOCKED);
  }
  if (!cameFromMastodonServer(request.url, { host, redirectUri: stored.redirectUri })) {
    logger.warn('[mastodon-connect/callback] the code did not come from the server of this flow', { instance: host });
    return popupError(ERROR_CODES.MASTODON_OAUTH_FAILED);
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
    const account = {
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
    };

    return await saveMastodonAccount({
      supabase,
      userId,
      startedViaWeb: context.startedVia === 'web',
      requestUrl: request.url,
      state,
      providerAccountId,
      accountName,
      account,
      profile,
      instanceHost: instance.host,
    });
  } catch (error) {
    if (shouldReportConnectFailure(error)) {
      await reportProfileFetchFailed('mastodon', 'connect', error, userId);
    }
    logger.error('[mastodon-connect/callback] connect failed', error);
    if (error instanceof MastodonError) {
      return popupError(connectErrorCode(error));
    }
    return popupError(ERROR_CODES.MASTODON_OAUTH_FAILED);
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler);
