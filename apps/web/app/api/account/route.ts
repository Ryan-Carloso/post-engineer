import { NextResponse } from 'next/server';
import { listSocialAccounts, deleteSocialAccount, type SocialAccountRecord } from '@/lib/social-accounts';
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
import { claimProfileSync, finishProfileSync, profileSyncIsRunning } from '@/lib/profile-sync-guard';
import { parseDisconnectAccountQuery, parseListAccountsQuery } from '@/lib/contracts/accounts';
import { listAccountBoundPersonaIds } from '@/lib/persona-publishing-accounts';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller, RATE_LIMITS } from '@/lib/rate-limit';

function parkedRcQuotaAccountIds(rows: unknown[]): Set<string> {
  const parked = new Set<string>();
  for (const row of rows) {
    const outcomes = (row as { publish_outcomes?: unknown }).publish_outcomes;
    if (!Array.isArray(outcomes)) continue;
    for (const outcome of outcomes) {
      if (typeof outcome !== 'object' || outcome === null) continue;
      const fields = outcome as Record<string, unknown>;
      if (fields.provider === '3speak' && fields.code === 'rc_quota' && fields.status === 'retrying'
        && typeof fields.accountId === 'string') {
        parked.add(fields.accountId);
      }
    }
  }
  return parked;
}

async function markRcQuotaPaused(
  supabase: Parameters<typeof listSocialAccounts>[0],
  userId: string,
  accounts: PublicAccountItem[],
): Promise<void> {
  if (!accounts.some((account) => account.provider === '3speak')) return;
  try {
    const { data, error } = await supabase
      .from('scheduled_posts')
      .select('publish_outcomes')
      .eq('user_id', userId)
      .eq('status', 'publishing')
      .filter('publish_outcomes', 'cs', '[{"code":"rc_quota","status":"retrying"}]');
    if (error !== null || !Array.isArray(data)) {
      logger.warn('[ACCOUNT] RC quota paused lookup failed, listing accounts without the badge', {
        reason: error?.message ?? 'unexpected response',
      });
      return;
    }
    const parked = parkedRcQuotaAccountIds(data);
    for (const account of accounts) {
      if (account.provider === '3speak' && parked.has(account.providerAccountId)) {
        account.pausedReason = 'rc_quota';
      }
    }
  } catch (error) {
    logger.warn('[ACCOUNT] RC quota paused lookup failed, listing accounts without the badge', {
      reason: error instanceof Error ? error.name : 'Error',
    });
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

    await markRcQuotaPaused(supabase, userId, accounts);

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
