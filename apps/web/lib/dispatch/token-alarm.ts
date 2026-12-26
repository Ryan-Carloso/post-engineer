import { guardAlarm, withWakeupAlarms, type AlarmDeps, type AlarmSyncResult, type AlarmTime } from '@/lib/dispatch/alarm-sync';
import { tokenWakeupKey } from '@/lib/dispatch/keys';
import { TOKEN_REFRESH_PROVIDERS } from '@/lib/contracts/providers';
import { tokenRefreshWindowMs } from '@/lib/social-token-refresh';

export const GONE_ACCOUNT_CANCEL_VERSION = Number.MAX_SAFE_INTEGER;

const FAILURE_MESSAGE = '[dispatch] token refresh alarm not changed; the next publish or refresh sets it again';
export function hasRefreshableToken(provider: string): boolean {
  return TOKEN_REFRESH_PROVIDERS.some((refreshed) => refreshed === provider);
}

export function tokenAlarmAt(expiresAt: Date, now: Date, after: Date | null, provider: string): Date | null {
  if (Number.isNaN(expiresAt.getTime())) return null;
  if (expiresAt.getTime() <= now.getTime()) return after === null ? new Date(now.getTime()) : null;
  const floor = after === null ? now.getTime() : Math.max(now.getTime(), after.getTime() + 1);
  return new Date(Math.max(expiresAt.getTime() - tokenRefreshWindowMs(provider), floor));
}

async function setTokenAlarm(
  deps: AlarmDeps,
  accountId: string,
  expiresAt: AlarmTime,
  after: Date | null,
  provider: string,
): Promise<AlarmSyncResult> {
  if (expiresAt === null) return 'none';
  const at = tokenAlarmAt(new Date(expiresAt), deps.clock(), after, provider);
  if (at === null) return 'none';
  await deps.wakeup.set(tokenWakeupKey(accountId), at, at.getTime());
  return 'scheduled';
}

async function readTokenAlarm(deps: AlarmDeps, accountId: string, after: Date | null): Promise<AlarmSyncResult> {
  const { data, error } = await deps.supabase
    .from('social_accounts')
    .select('provider, token_expires_at')
    .eq('id', accountId)
    .maybeSingle();
  if (error) throw new Error(`social_accounts token expiry read failed: ${error.message}`);
  const row = data as { provider?: unknown; token_expires_at?: unknown } | null;
  if (row === null || !hasRefreshableToken(String(row.provider)) || typeof row.token_expires_at !== 'string') {
    return 'none';
  }
  return setTokenAlarm(deps, accountId, row.token_expires_at, after, String(row.provider));
}

export function syncTokenAlarmWith(
  deps: AlarmDeps,
  accountId: string,
  expiresAt: AlarmTime,
  provider: string,
): Promise<AlarmSyncResult> {
  return guardAlarm(deps, FAILURE_MESSAGE, { account_id: accountId }, () => setTokenAlarm(deps, accountId, expiresAt, null, provider));
}

export function resyncTokenAlarmWith(deps: AlarmDeps, accountId: string, after: Date): Promise<AlarmSyncResult> {
  return guardAlarm(deps, FAILURE_MESSAGE, { account_id: accountId }, () => readTokenAlarm(deps, accountId, after));
}

export function cancelTokenAlarmWith(deps: AlarmDeps, accountId: string): Promise<AlarmSyncResult> {
  return guardAlarm(deps, FAILURE_MESSAGE, { account_id: accountId }, async () => {
    await deps.wakeup.cancel(tokenWakeupKey(accountId), GONE_ACCOUNT_CANCEL_VERSION);
    return 'none';
  });
}

export function syncTokenAlarm(accountId: string, expiresAt: AlarmTime, provider: string): Promise<AlarmSyncResult> {
  return withWakeupAlarms({ account_id: accountId }, (deps) => syncTokenAlarmWith(deps, accountId, expiresAt, provider));
}

export function resyncTokenAlarm(accountId: string, after: Date): Promise<AlarmSyncResult> {
  return withWakeupAlarms({ account_id: accountId }, (deps) => resyncTokenAlarmWith(deps, accountId, after));
}

export function cancelTokenAlarm(accountId: string): Promise<AlarmSyncResult> {
  return withWakeupAlarms({ account_id: accountId }, (deps) => cancelTokenAlarmWith(deps, accountId));
}
