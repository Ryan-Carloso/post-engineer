import { NextResponse, after } from 'next/server';
import { listSocialAccounts, deleteSocialAccount, getEncryptedTokensByIds, type SocialAccountRecord } from '@/lib/social-accounts';
import { cancelNativeOnAccountDisconnect } from '@/lib/native/sync-actions';
import { isNativeProvider } from '@/lib/contracts/providers';
import { toPublicAccountSafe, type AccountProvider, type PublicAccountItem, type SocialProvider } from '@/lib/providers/registry';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { syncAccountProfile, credentialFailureHeld, isCredentialSyncFailure, profileSyncPending, recordProfileSyncFailure } from '@/lib/account-profile-sync';
import { TimeoutError } from '@/lib/errors';
import { withTimeout, TIMEOUT_CONFIG } from '@/lib/timeout';
import { logger } from '@/lib/logger';
import { claimProfileSync, finishProfileSync, profileSyncIsRunning, startProfileSync } from '@/lib/profile-sync-guard';
import { parseDisconnectAccountQuery, parseListAccountsQuery } from '@/lib/contracts/accounts';
import { listAccountBoundPersonaIds } from '@/lib/persona-publishing-accounts';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller, RATE_LIMITS } from '@/lib/rate-limit';

async function loadEncryptedTokens(
  userId: string,
  records: readonly { id: string }[],
  forceRefresh: boolean,
): Promise<ReadonlyMap<string, string> | undefined> {
  if (forceRefresh || records.length === 0) return undefined;
  const abort = new AbortController();
  try {
    return await withTimeout(
      getEncryptedTokensByIds(
        createSupabaseServiceClient(),
        userId,
        records.map((record) => record.id),
        abort.signal,
      ),
      { timeoutMs: TIMEOUT_CONFIG.ACCOUNT_PROFILE_SYNC_TIMEOUT, abortController: abort },
    );
  } catch (error) {
    logger.warn('[ACCOUNT] Batch token read failed; probing accounts one by one', {
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

function accountStatus(record: SocialAccountRecord, now: Date, failedRecordIds: ReadonlySet<string>): 'ok' | 'error' {
  const broken = failedRecordIds.has(record.id) || credentialFailureHeld(record, now) || record.needsReconnect === true;
  return broken ? 'error' : 'ok';
}

async function resolveRecordsForRead(
  supabase: Parameters<typeof listSocialAccounts>[0],
  userId: string,
  records: Awaited<ReturnType<typeof listSocialAccounts>>,
  refresh: boolean,
): Promise<{
  records: Awaited<ReturnType<typeof listSocialAccounts>>;
  failedRecordIds: ReadonlySet<string>;
  refreshFailedIds: ReadonlySet<string>;
}> {
  const failedRecordIds = new Set<string>();
  const refreshFailedIds = new Set<string>();
  if (!refresh) {
    scheduleBackgroundProfileSync(supabase, userId, records);
    return { records, failedRecordIds, refreshFailedIds };
  }
  const refreshed = await syncRecordsForRefresh(supabase, userId, records, failedRecordIds, refreshFailedIds);
  return { records: refreshed, failedRecordIds, refreshFailedIds };
}

function syncRecordsForRefresh(
  supabase: Parameters<typeof listSocialAccounts>[0],
  userId: string,
  records: Awaited<ReturnType<typeof listSocialAccounts>>,
  failedRecordIds: Set<string>,
  refreshFailedIds: Set<string>,
): Promise<Awaited<ReturnType<typeof listSocialAccounts>>> {
  const syncToken = claimProfileSync(userId, Date.now());
  const syncs = Promise.all(records.map(async (record) => {
    const syncAbort = new AbortController();
    try {
      return await withTimeout(
        syncAccountProfile(supabase, userId, record, { force: true, signal: syncAbort.signal }),
        { timeoutMs: TIMEOUT_CONFIG.ACCOUNT_PROFILE_SYNC_TIMEOUT, abortController: syncAbort },
      );
    } catch (error) {
      logger.error('[ACCOUNT] Profile sync failed, keeping the stored profile', error, { recordId: record.id, provider: record.provider });
      if (isCredentialSyncFailure(error)) failedRecordIds.add(record.id);
      refreshFailedIds.add(record.id);
      if (error instanceof TimeoutError) await recordProfileSyncFailure(supabase, userId, record, error);
      return record;
    }
  }));
  return syncs.finally(() => {
    finishProfileSync(userId, syncToken);
  });
}

function scheduleBackgroundProfileSync(
  supabase: Parameters<typeof listSocialAccounts>[0],
  userId: string,
  records: Awaited<ReturnType<typeof listSocialAccounts>>,
): void {
  const now = new Date();
  if (!records.some((record) => profileSyncPending(record, now))) return;
  const syncToken = startProfileSync(userId, Date.now());
  if (syncToken === null) return;
  const task = async (): Promise<void> => {
    try {
      const tokensById = await loadEncryptedTokens(userId, records, false);
      await Promise.all(records.map(async (record) => {
        const syncAbort = new AbortController();
        try {
          await withTimeout(
            syncAccountProfile(supabase, userId, record, { force: false, signal: syncAbort.signal, tokensById }),
            { timeoutMs: TIMEOUT_CONFIG.ACCOUNT_PROFILE_SYNC_TIMEOUT, abortController: syncAbort },
          );
        } catch (error) {
          logger.error('[ACCOUNT] Profile sync failed, keeping the stored profile', error, { recordId: record.id, provider: record.provider });
          if (error instanceof TimeoutError) await recordProfileSyncFailure(supabase, userId, record, error);
        }
      }));
    } catch (error) {
      logger.error('[ACCOUNT] Background profile sync failed', error, { userId });
    } finally {
      finishProfileSync(userId, syncToken);
    }
  };
  try {
    after(task);
  } catch {
    void task();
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
    const now = new Date();
    const syncWasRunning = profileSyncIsRunning(userId, now.getTime());
    const resolved = await resolveRecordsForRead(supabase, userId, records, parsed.refresh);
    const refreshPending = syncWasRunning
      || resolved.records.some((record) => !resolved.refreshFailedIds.has(record.id) && profileSyncPending(record, now));
    const accounts: PublicAccountItem[] = [];
    for (const effectiveRecord of resolved.records) {
      const mapped = toPublicAccountSafe(effectiveRecord, accountStatus(effectiveRecord, now, resolved.failedRecordIds));
      if (mapped) {
        accounts.push(mapped);
      } else {
        logger.error('[ACCOUNT] Dropped a row with an unknown provider', undefined, { recordId: effectiveRecord.id, provider: effectiveRecord.provider });
      }
    }

    return NextResponse.json({
      authenticated: true,
      accounts,
      refreshPending,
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
    if (auth.isApiKey === true && auth.personaIds !== null && auth.personaIds !== undefined) {
      const boundPersonaIds = await listAccountBoundPersonaIds(
        supabase,
        auth.userId,
        provider as SocialProvider,
        providerAccountId,
      );
      const scope = auth.personaIds;
      if (boundPersonaIds.length === 0 || boundPersonaIds.some((id) => !scope.includes(id))) {
        return NextResponse.json(
          {
            success: false,
            error: 'PERSONA_SCOPE_DENIED',
            message: 'This API key cannot disconnect this account.',
          },
          { status: 403 }
        );
      }
    }
    if (isNativeProvider(provider)) {
      await cancelNativeOnAccountDisconnect(
        'DELETE /api/account',
        auth.userId,
        provider,
        providerAccountId,
      );
    }
    await deleteSocialAccount(supabase, auth.userId, provider as AccountProvider, providerAccountId);
    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error('[ACCOUNT] Failed to disconnect account', error);
    return NextResponse.json(
      { success: false, message: 'Failed to disconnect account.', error: 'DELETE_ERROR' },
      { status: 500 }
    );
  }
}

export const GET = withApiErrorReporting('GET /api/account', getHandler, {
  reportSuccess: false,
  getUserId: resolveReportingUserId,
});
export const DELETE = withApiErrorReporting('DELETE /api/account', deleteHandler, { getUserId: resolveReportingUserId });
