import { NextResponse } from 'next/server';
import { listSocialAccounts, deleteSocialAccount, getEncryptedTokensByIds } from '@/lib/social-accounts';
import { cancelNativeOnAccountDisconnect } from '@/lib/native/sync-actions';
import { isNativeProvider } from '@/lib/contracts/providers';
import { toPublicAccountSafe, type PublicAccountItem, type SocialProvider } from '@/lib/providers/registry';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { syncAccountProfile, credentialFailureHeld } from '@/lib/account-profile-sync';
import { TokenDecryptError } from '@/lib/token-crypto';
import { TimeoutError } from '@/lib/errors';
import { withTimeout, TIMEOUT_CONFIG } from '@/lib/timeout';
import { isUnauthorizedError } from '@/lib/upload/account-unauthorized';
import { logger } from '@/lib/logger';
import { parseDisconnectAccountQuery, parseListAccountsQuery } from '@/lib/contracts/accounts';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller, RATE_LIMITS } from '@/lib/rate-limit';

function isCredentialFailure(error: unknown): boolean {
  return error instanceof TokenDecryptError || isUnauthorizedError(error);
}

async function loadEncryptedTokens(
  userId: string,
  records: readonly { id: string }[],
  forceRefresh: boolean,
): Promise<ReadonlyMap<string, string> | undefined> {
  if (forceRefresh || records.length === 0) return undefined;
  try {
    return await getEncryptedTokensByIds(
      createSupabaseServiceClient(),
      userId,
      records.map((record) => record.id),
    );
  } catch (error) {
    logger.warn('[ACCOUNT] Batch token read failed; probing accounts one by one', {
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

async function getHandler(request: Request) {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) {
    return NextResponse.json(
      { authenticated: false, accounts: [], message: 'Authentication required.' },
      { status: 401 }
    );
  }
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.accountList), auth.userId);
  if (limited) return limited;
  const parsed = parseListAccountsQuery(new URL(request.url).searchParams);
  if (!parsed.ok) {
    return NextResponse.json(
      { authenticated: true, accounts: [], message: parsed.error, error: parsed.code },
      { status: 400 }
    );
  }
  if (parsed.refresh) {
    const refreshLimited = await applyRateLimit(request, RATE_LIMITS.accountProfileRefresh, auth.userId);
    if (refreshLimited) return refreshLimited;
  }
  const userId = auth.userId;
  const supabase = auth.isApiKey === true || auth.isOAuth === true
    ? createSupabaseServiceClient()
    : await createSupabaseServerClient();

  try {
    const listAbort = new AbortController();
    const records = await withTimeout(listSocialAccounts(supabase, userId, undefined, listAbort.signal), { timeoutMs: TIMEOUT_CONFIG.ACCOUNT_LIST_TIMEOUT, abortController: listAbort });
    const tokensById = await loadEncryptedTokens(userId, records, parsed.refresh);
    const failedRecordIds = new Set<string>();
    const effectiveRecords = await Promise.all(records.map(async (record) => {
      const syncAbort = new AbortController();
      try {
        return await withTimeout(
          syncAccountProfile(supabase, userId, record, { force: parsed.refresh, signal: syncAbort.signal, tokensById }),
          { timeoutMs: TIMEOUT_CONFIG.ACCOUNT_PROFILE_SYNC_TIMEOUT, abortController: syncAbort },
        );
      } catch (error) {
        logger.error('[ACCOUNT] Profile sync failed, keeping the stored profile', error, { recordId: record.id, provider: record.provider });
        if (isCredentialFailure(error)) failedRecordIds.add(record.id);
        return record;
      }
    }));
    const now = new Date();
    const accounts: PublicAccountItem[] = [];
    for (const effectiveRecord of effectiveRecords) {
      const broken = failedRecordIds.has(effectiveRecord.id) || credentialFailureHeld(effectiveRecord, now) || effectiveRecord.needsReconnect === true;
      const mapped = toPublicAccountSafe(effectiveRecord, broken ? 'error' : 'ok');
      if (mapped) {
        accounts.push(mapped);
      } else {
        logger.error('[ACCOUNT] Dropped a row with an unknown provider', undefined, { recordId: effectiveRecord.id, provider: effectiveRecord.provider });
      }
    }

    return NextResponse.json({
      authenticated: true,
      accounts,
      message: 'Accounts retrieved from Supabase',
    });
  } catch (error) {
    if (error instanceof TimeoutError) {
      logger.error('[ACCOUNT] Failed to list accounts', error);
      return NextResponse.json(
        { authenticated: false, accounts: [], message: 'Failed to list accounts.', error: 'LIST_TIMEOUT' },
        { status: 408 }
      );
    }
    logger.error('[ACCOUNT] Failed to list accounts', error);
    return NextResponse.json(
      { authenticated: false, accounts: [], message: 'Failed to list accounts.', error: 'LIST_ERROR' },
      { status: 500 }
    );
  }
}

async function deleteHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) {
    return NextResponse.json(
      { authenticated: false, message: 'Authentication required.' },
      { status: 401 }
    );
  }
  const limited = await applyRateLimit(request, RATE_LIMITS.accountDisconnect, auth.userId);
  if (limited) return limited;

  const params = new URL(request.url).searchParams;
  const parsed = parseDisconnectAccountQuery(params);
  if (!parsed.ok) {
    return NextResponse.json(
      { success: false, error: parsed.code, message: parsed.error },
      { status: 400 }
    );
  }
  const { provider, providerAccountId } = parsed.query;

  const supabase = auth.isApiKey === true || auth.isOAuth === true
    ? createSupabaseServiceClient()
    : await createSupabaseServerClient();

  try {
    if (isNativeProvider(provider)) {
      await cancelNativeOnAccountDisconnect(
        'DELETE /api/account',
        auth.userId,
        provider,
        providerAccountId,
      );
    }
    await deleteSocialAccount(supabase, auth.userId, provider as SocialProvider, providerAccountId);
    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error('[ACCOUNT] Failed to disconnect account', error);
    return NextResponse.json(
      { success: false, message: 'Failed to disconnect account.', error: 'DELETE_ERROR' },
      { status: 500 }
    );
  }
}

export const GET = withApiErrorReporting('GET /api/account', getHandler, { getUserId: resolveReportingUserId });
export const DELETE = withApiErrorReporting('DELETE /api/account', deleteHandler, { getUserId: resolveReportingUserId });
