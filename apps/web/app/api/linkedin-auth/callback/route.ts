import { NextRequest } from 'next/server';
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
import {
  createPendingConfirmationState,
  pendingConfirmationRedirect,
  storePendingConfirmation,
  type PendingConfirmationAccount,
} from '@/lib/oauth/pending-confirmation';
import { trackApiEvent } from '@/lib/analytics';

async function saveLinkedInAccounts(input: {
  requestUrl: string;
  state: string | null;
  userId: string;
  viaMcp: boolean;
  accounts: PendingConfirmationAccount[];
  successAccount: Record<string, unknown>;
}): Promise<Response> {
  if (input.viaMcp) {
    const pending = createPendingConfirmationState();
    await storePendingConfirmation(createSupabaseServiceClient(), {
      userId: input.userId,
      provider: 'linkedin',
      state: pending.state,
      accounts: input.accounts,
    });
    return pendingConfirmationRedirect(input.requestUrl, 'linkedin', pending.state, input.state);
  }
  const supabase = await createSupabaseServerClient();
  const { upsertSocialAccount } = await import('@/lib/social-accounts');
  for (const account of input.accounts) {
    await upsertSocialAccount(supabase, { userId: input.userId, provider: 'linkedin', ...account });
  }
  return oauthPopupResponse('linkedin-oauth-success', { account: input.successAccount });
}

function linkedinRefreshFields(
  refreshToken: string | null,
  refreshTokenExpiresIn: number | null,
): Record<string, string | number> {
  const fields: Record<string, string | number> = {};
  if (typeof refreshToken === 'string') fields.refresh_token = refreshToken;
  if (typeof refreshTokenExpiresIn === 'number') {
    fields.refresh_token_expiry_date = Date.now() + refreshTokenExpiresIn * 1000;
  }
  return fields;
}

async function connectLinkedIn(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const error = searchParams.get('error');
  const errorDescription = searchParams.get('error_description');
  const state = searchParams.get('state');

  if (error) {
    return oauthPopupResponse('linkedin-oauth-error', {
      error: `LinkedIn OAuth error: ${error}`,
      detail: errorDescription,
    });
  }

  if (!code) {
    return oauthPopupResponse('linkedin-oauth-error', {
      error: 'Missing authorization code',
    });
  }

  const callbackAuth = await resolveOAuthCallbackAuth(
    request,
    state,
    await sessionUserId(),
    () => createSupabaseServiceClient(),
    'linkedin'
  );
  if (!callbackAuth.ok) {
    return oauthPopupResponse('linkedin-oauth-error', { error: callbackAuth.error });
  }
  const userId = callbackAuth.userId;

  let accessToken: string;
  let expiresIn: number;
  let refreshToken: string | null;
  let refreshTokenExpiresIn: number | null;
  let scopes: string[];
  try {
    const { exchangeLinkedInCodeForToken } = await import('@/lib/linkedin');
    const token = await exchangeLinkedInCodeForToken(code, callbackAuth.redirectUri);
    accessToken = token.access_token;
    expiresIn = token.expires_in;
    refreshToken = token.refresh_token;
    refreshTokenExpiresIn = token.refresh_token_expires_in;
    scopes = token.scopes;
    trackApiEvent('linkedin_token_response_shape', {
      user_id: userId,
      has_refresh_credential: refreshToken !== null,
      has_refresh_expiry: refreshTokenExpiresIn !== null,
    });
  } catch (tokenErr) {
    const msg = tokenErr instanceof Error ? tokenErr.message : String(tokenErr);
    logger.error('[linkedin-auth/callback] token exchange failed', tokenErr);
    await reportProfileFetchFailed('linkedin', 'connect', tokenErr, userId);
    return oauthPopupResponse('linkedin-oauth-error', {
      error: `Failed to obtain LinkedIn token: ${msg}`,
    });
  }

  let memberId: string;
  let memberName: string | null;
  let memberPicture: string | null;
  try {
    const { fetchLinkedInMemberProfile } = await import('@/lib/linkedin');
    const profile = await fetchLinkedInMemberProfile(accessToken);
    memberId = profile.id;
    memberName = profile.name;
    memberPicture = profile.picture;
    reportProfileFetched('linkedin', 'connect', { accountName: profile.name, pictureUrl: profile.picture });
  } catch (profileErr) {
    const msg = profileErr instanceof Error ? profileErr.message : String(profileErr);
    logger.error('[linkedin-auth/callback] profile fetch failed', profileErr);
    await reportProfileFetchFailed('linkedin', 'connect', profileErr, userId);
    return oauthPopupResponse('linkedin-oauth-error', {
      error: `Failed to fetch LinkedIn profile: ${msg}`,
    });
  }

  let organizations: Array<{ id: string; name: string | null }> = [];
  try {
    const { canListLinkedInOrganizations, fetchLinkedInAdminOrganizations } = await import('@/lib/linkedin');
    if (canListLinkedInOrganizations(scopes)) organizations = await fetchLinkedInAdminOrganizations(accessToken);
  } catch (orgsErr) {
    logger.error('[linkedin-auth/callback] orgs fetch failed (non-blocking)', orgsErr);
  }

  const tokenExpiresAt = new Date(Date.now() + expiresIn * 1000);
  const refreshFields = linkedinRefreshFields(refreshToken, refreshTokenExpiresIn);

  try {
    const accounts: PendingConfirmationAccount[] = [
      {
        providerAccountId: memberId,
        accountName: memberName,
        accountMetadata: {
          kind: 'member',
          name: memberName,
          picture: memberPicture,
          profileSyncedAt: new Date().toISOString(),
        },
        tokens: {
          access_token: accessToken,
          ...refreshFields,
          token_type: 'bearer',
          expiry_date: tokenExpiresAt.getTime(),
          member_urn: `urn:li:person:${memberId}`,
        },
        tokenExpiresAt,
      },
    ];

    for (const organization of organizations) {
      accounts.push({
        providerAccountId: organization.id,
        accountName: organization.name,
        accountMetadata: { kind: 'organization', name: organization.name },
        tokens: {
          access_token: accessToken,
          ...refreshFields,
          token_type: 'bearer',
          expiry_date: tokenExpiresAt.getTime(),
          member_urn: `urn:li:person:${memberId}`,
        },
        tokenExpiresAt,
      });
    }

    return await saveLinkedInAccounts({
      requestUrl: request.url,
      state,
      userId,
      viaMcp: callbackAuth.viaMcp,
      accounts,
      successAccount: {
        memberId,
        memberName,
        organizations,
        provider: 'linkedin',
        connectedAt: Date.now(),
        lastUsed: Date.now(),
      },
    });
  } catch (dbErr) {
    const msg = dbErr instanceof Error ? dbErr.message : String(dbErr);
    logger.error('[linkedin-auth/callback] account save failed', dbErr);
    await reportProfileFetchFailed('linkedin', 'connect', dbErr, userId);
    return oauthPopupResponse('linkedin-oauth-error', {
      error: `Failed to save account to database: ${msg}`,
    });
  }
}

async function getHandler(request: NextRequest) {
  const limited = await limitSocialCallback(request, 'linkedin-oauth-error', RATE_LIMITS.socialCallback);
  return limited ?? connectLinkedIn(request);
}

export const GET = withApiErrorReporting('GET /api/linkedin-auth/callback', getHandler);
