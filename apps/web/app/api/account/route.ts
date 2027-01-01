import { NextResponse } from 'next/server';
import { listSocialAccounts, deleteSocialAccount, type SocialAccountRecord } from '@/lib/social-accounts';
import { cancelNativeOnAccountDisconnect } from '@/lib/native/sync-actions';
import { LIVE_PROVIDERS, isNativeProvider } from '@/lib/contracts/providers';
import { liveService } from '@/lib/live-route';
import { toPublicAccountSafe, type AccountProvider, type PublicAccountItem } from '@/lib/providers/registry';
import { classifyAccountBreak, isEmailNotVerified, storedBreakReason, type AccountBreakClass } from '@/lib/account-break';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { syncAccountProfile, credentialFailureHeld, forcedSyncHeld, isCredentialSyncFailure, profileSyncPending, recordProfileSyncFailure } from '@/lib/account-profile-sync';
import { TimeoutError } from '@/lib/errors';
import { withTimeout, TIMEOUT_CONFIG } from '@/lib/timeout';
import { logger } from '@/lib/logger';
import { claimProfileSync, finishProfileSync, profileSyncIsRunning } from '@/lib/profile-sync-guard';
import { parseDisconnectAccountQuery, parseListAccountsQuery } from '@/lib/contracts/accounts';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { takeYouTubeUserCall } from '@/lib/youtube-user-limits';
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

type FailedRecords = ReadonlyMap<string, AccountBreakClass>;

function accountStatus(record: SocialAccountRecord, now: Date, failedRecords: FailedRecords): 'ok' | 'error' {
  const broken =
    failedRecords.has(record.id) ||
    credentialFailureHeld(record, now) ||
    record.needsReconnect === true ||
    isEmailNotVerified(record.accountMetadata);
  return broken ? 'error' : 'ok';
}

function publicAccount(record: SocialAccountRecord, now: Date, failedRecords: FailedRecords): PublicAccountItem | null {
  const status = accountStatus(record, now, failedRecords);
  const account = toPublicAccountSafe(record, status);
  if (account === null || status === 'ok') return account;
  const reason = failedRecords.get(record.id) ?? storedBreakReason(record.accountMetadata.profileSyncFailedReason);
  return reason === null ? account : { ...account, statusReason: reason };
}

async function resolveRecordsForRead(
  supabase: Parameters<typeof listSocialAccounts>[0],
  userId: string,
  records: Awaited<ReturnType<typeof listSocialAccounts>>,
  refresh: boolean,
): Promise<{
  records: Awaited<ReturnType<typeof listSocialAccounts>>;
  failedRecords: FailedRecords;
  refreshFailedIds: ReadonlySet<string>;
}> {
  const failedRecords = new Map<string, AccountBreakClass>();
  const refreshFailedIds = new Set<string>();
  if (!refresh) {
    return { records, failedRecords, refreshFailedIds };
  }
  const refreshed = await syncRecordsForRefresh(supabase, userId, records, failedRecords, refreshFailedIds);
  return { records: refreshed, failedRecords, refreshFailedIds };
}

async function youtubeRefreshOverLimit(userId: string, record: SocialAccountRecord): Promise<boolean> {
  const now = new Date();
  if (record.provider !== 'youtube' || forcedSyncHeld(record, now)) return false;
  const daily = await takeYouTubeUserCall('read', userId, now);
  if (daily.allowed) return false;
  logger.warn('[ACCOUNT] Daily YouTube limit of the user reached, keeping the stored profile', {
    record_id: record.id,
    user_id: userId,
  });
  return true;
}

function syncRecordsForRefresh(
  supabase: Parameters<typeof listSocialAccounts>[0],
  userId: string,
  records: Awaited<ReturnType<typeof listSocialAccounts>>,
  failedRecords: Map<string, AccountBreakClass>,
  refreshFailedIds: Set<string>,
): Promise<Awaited<ReturnType<typeof listSocialAccounts>>> {
  const syncToken = claimProfileSync(userId, Date.now());
  const syncs = Promise.all(records.map(async (record) => {
    const syncAbort = new AbortController();
    try {
      if (await youtubeRefreshOverLimit(userId, record)) {
        refreshFailedIds.add(record.id);
        return record;
      }
      return await withTimeout(
        syncAccountProfile(supabase, userId, record, { force: true, signal: syncAbort.signal }),
        { timeoutMs: TIMEOUT_CONFIG.ACCOUNT_PROFILE_SYNC_TIMEOUT, abortController: syncAbort },
      );
    } catch (error) {
      logger.error('[ACCOUNT] Profile sync failed, keeping the stored profile', error, { recordId: record.id, provider: record.provider });
      const reason = classifyAccountBreak(error);
      if (reason !== null && isCredentialSyncFailure(error)) failedRecords.set(record.id, reason);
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
      const mapped = publicAccount(effectiveRecord, now, resolved.failedRecords);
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
    let stillScheduled: string[] = [];
    if (isNativeProvider(provider)) {
      const cancelled = await cancelNativeOnAccountDisconnect(
        'DELETE /api/account',
        auth.userId,
        provider,
        providerAccountId,
      );
      if (cancelled.refusal !== null) return cancelled.refusal;
      stillScheduled = cancelled.stillScheduled;
    }
    const liveProvider = LIVE_PROVIDERS.find((known) => known === provider);
    if (liveProvider !== undefined) await liveService().endForAccount({ userId: auth.userId }, liveProvider, providerAccountId);
    await deleteSocialAccount(supabase, auth.userId, provider as AccountProvider, providerAccountId);
    return NextResponse.json({ success: true, ...(stillScheduled.length === 0 ? {} : { stillScheduled }) });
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
