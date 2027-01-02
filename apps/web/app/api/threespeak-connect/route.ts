import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireWebSession } from '@/lib/request-auth';
import { encryptTokens } from '@/lib/token-crypto';
import { ThreespeakError, fetchThreespeakProfile, loginToThreespeak } from '@/lib/threespeak';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { routeErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { isFilled, parseConnectFields, connectFieldsRefusal, type ConnectFieldsFailure } from '@/lib/connect-fields';
import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { logger } from '@/lib/logger';

async function readThreespeakProfileMetadata(username: string): Promise<Record<string, unknown> | null> {
  try {
    const profile = await fetchThreespeakProfile(username);
    reportProfileFetched('3speak', 'connect', { accountName: profile.displayName, pictureUrl: profile.pictureUrl });
    return {
      ...(profile.displayName === null ? {} : { name: profile.displayName }),
      ...(profile.pictureUrl === null ? {} : { profilePictureUrl: profile.pictureUrl }),
      profileSyncedAt: new Date().toISOString(),
    };
  } catch (error) {
    logger.warn('[threespeak-connect] profile read failed, connecting without it', {
      error: error instanceof Error ? error.message : String(error),
    });
    await reportProfileFetchFailed('3speak', 'connect', error);
    return null;
  }
}

async function resolveAccountMetadata(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  username: string,
): Promise<Record<string, unknown>> {
  const profileMetadata = await readThreespeakProfileMetadata(username);
  const { data: existing, error } = await supabase
    .from('social_accounts')
    .select('account_metadata')
    .eq('user_id', userId)
    .eq('provider', '3speak')
    .eq('provider_account_id', username)
    .maybeSingle();
  if (error) throw error;
  const stored: Record<string, unknown> = existing === null ? {} : existing.account_metadata as Record<string, unknown>;
  if (profileMetadata === null) return stored;
  const merged: Record<string, unknown> = { ...stored, ...profileMetadata };
  delete merged.profileSyncFailedAt;
  delete merged.profileSyncFailedReason;
  return merged;
}

async function readCredentials(request: Request): Promise<
  | { ok: true; username: string; postingKey: string }
  | ConnectFieldsFailure
> {
  const read = await parseConnectFields(request, ['username', 'postingKey']);
  if (!read.ok) return read;
  const { username, postingKey } = read.fields;
  if (!isFilled(username)) return { ok: false, error: 'Hive username is required.', field: 'username' };
  if (!isFilled(postingKey)) return { ok: false, error: 'Hive posting key is required.', field: 'postingKey' };
  return { ok: true, username: username.trim(), postingKey };
}

async function postHandler(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.threespeakConnect);
  if (limited) return limited;

  const { auth, error: authError } = await requireWebSession(request, { confirmSession: true });
  if (authError || !auth) {
    return authError ?? routeErrorResponse(401, 'Authentication required.', 'POST /api/threespeak-connect');
  }

  const credentials = await readCredentials(request);
  if (!credentials.ok) return connectFieldsRefusal(credentials, 'POST /api/threespeak-connect');
  const { username, postingKey } = credentials;

  const supabase = createSupabaseServiceClient();

  try {
    const { username: normalizedUsername } = await loginToThreespeak(username, postingKey);
    const accountMetadata = await resolveAccountMetadata(supabase, auth.userId, normalizedUsername);

    const encrypted = encryptTokens(
      {
        access_token: postingKey,
        token_type: 'threespeak_posting_key',
        handle: normalizedUsername,
      },
      {
        purpose: 'social-account-tokens',
        userId: auth.userId,
        provider: '3speak',
        accountId: normalizedUsername,
      },
    );

    const { data: upserted, error: upsertError } = await supabase
      .from('social_accounts')
      .upsert(
        {
          user_id: auth.userId,
          provider: '3speak',
          provider_account_id: normalizedUsername,
          account_name: normalizedUsername,
          account_metadata: accountMetadata,
          encrypted_tokens: encrypted,
          needs_reconnect: false,
        },
        { onConflict: 'user_id,provider,provider_account_id' },
      )
      .select('id')
      .single();

    if (upsertError || !upserted) {
      await reportProfileFetchFailed('3speak', 'connect', upsertError ?? new Error('Could not save the 3Speak account.'), auth.userId);
      return routeErrorResponse(500, 'Could not save the 3Speak account.', 'POST /api/threespeak-connect', {
        cause: upsertError,
        metadata: { user_id: auth.userId },
      });
    }

    return NextResponse.json({ success: true, accountId: upserted.id, username: normalizedUsername });
  } catch (error) {
    await reportProfileFetchFailed('3speak', 'connect', error, auth.userId);
    const isInvalidCredentials =
      (error instanceof ThreespeakError && error.code === 'invalid_credentials') ||
      (error instanceof Error && error.name === 'ThreespeakError' && /Invalid Hive/i.test(error.message));
    if (isInvalidCredentials) {
      return routeErrorResponse(422, errorMessage(ERROR_CODES.THREESPEAK_CREDENTIAL_REJECTED), 'POST /api/threespeak-connect', {
        code: ERROR_CODES.THREESPEAK_CREDENTIAL_REJECTED,
      });
    }
    if (error instanceof ThreespeakError && error.code === 'login_failed') {
      return routeErrorResponse(502, errorMessage(ERROR_CODES.THREESPEAK_UNAVAILABLE), 'POST /api/threespeak-connect', {
        code: ERROR_CODES.THREESPEAK_UNAVAILABLE,
        cause: error,
        metadata: { user_id: auth.userId },
      });
    }
    return routeErrorResponse(500, 'Could not connect the 3Speak account.', 'POST /api/threespeak-connect', {
      cause: error,
      metadata: { user_id: auth.userId },
      logMessage: '3Speak connection failed.',
    });
  }
}

export const POST = withApiErrorReporting('POST /api/threespeak-connect', postHandler, { getUserId: resolveReportingUserId });
