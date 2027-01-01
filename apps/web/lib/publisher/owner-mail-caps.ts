import { PROVIDER_LABELS } from '@/lib/account-options';
import { isSocialProvider } from '@/lib/contracts/providers';
import { logger } from '@/lib/logger';
import { providerFailureNotice } from '@/lib/publish-user-notice';
import type { MailDb, PublishFailure } from '@/lib/publisher/owner-mail';

const CAUSE_CAP_WINDOW_DAYS = 5;

const ACTIONABLE_CODES: ReadonlySet<string> = new Set([
  'token_expired',
  'token_missing',
  'disconnected',
  'account_suspended',
  'insufficient_scopes',
  'email_not_verified',
  'permission_denied',
  'content_rejected',
  'provider_plan_required',
  'provider_app_trial',
  'publication_permission_denied',
  'publication_not_found',
  'invalid_site_url',
  'publish_unknown',
  'endpoint_unavailable',
  'provider_unavailable',
]);

const UNCLASSIFIED_CODES: ReadonlySet<string> = new Set(['retries_exhausted', 'transient', 'publish_rejected']);

export function isActionableFailure(failure: PublishFailure): boolean {
  return failure.requiresUser === true || (failure.code !== undefined && ACTIONABLE_CODES.has(failure.code));
}

export function isClassifiedFailure(failure: PublishFailure): boolean {
  return failure.code !== undefined && failure.code !== '' && !UNCLASSIFIED_CODES.has(failure.code);
}

function failureCode(failure: PublishFailure): string {
  return failure.code === undefined ? '' : failure.code;
}

function failureCauseKey(failure: PublishFailure): string {
  return `${failure.provider}\u0000${failure.accountId}\u0000${failureCode(failure)}`;
}

export function causeClaimKey(failure: PublishFailure): string {
  return `publish-cause:${failure.provider}:${failure.accountId}:${failureCode(failure)}`;
}

function suppressedKey(failure: PublishFailure): string {
  return `suppressed:${failure.provider}:${failure.accountId}:${failureCode(failure)}`;
}

export function dedupFailures(failures: PublishFailure[]): PublishFailure[] {
  const seen = new Set<string>();
  const deduped: PublishFailure[] = [];
  for (const failure of failures) {
    const key = failureCauseKey(failure);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(failure);
  }
  return deduped;
}

interface SuppressedCause {
  key: string;
  provider: string;
  accountId: string;
  code: string;
}

function parseSuppressedKey(key: string): SuppressedCause | null {
  if (!key.startsWith('suppressed:')) return null;
  const parts = key.slice('suppressed:'.length).split(':');
  if (parts.length < 3) return null;
  const provider = parts[0];
  const code = parts[parts.length - 1];
  const accountId = parts.slice(1, -1).join(':');
  if (provider === undefined || provider === '' || code === undefined || code === '') return null;
  return { key, provider, accountId, code };
}

interface RpcOutcome {
  data: unknown;
  failed: boolean;
}

async function rpc(db: MailDb, fn: string, args: Record<string, unknown>): Promise<RpcOutcome> {
  try {
    const { data, error } = await db.rpc(fn, args);
    if (error !== null) {
      logger.error('[OWNER_ALERT] claim failed', new Error(error.message ?? 'claim failed'));
      return { data: null, failed: true };
    }
    return { data, failed: false };
  } catch (error) {
    logger.error('[OWNER_ALERT] claim failed', error instanceof Error ? error : new Error('claim failed'));
    return { data: null, failed: true };
  }
}

export type BudgetClaim = { state: 'claimed'; key: string } | { state: 'denied' | 'error' };

export async function claimBudget(db: MailDb, userId: string): Promise<BudgetClaim> {
  const { data, failed } = await rpc(db, 'claim_owner_alert_budget', { p_user_id: userId });
  if (failed) return { state: 'error' };
  return typeof data === 'string' && data !== '' ? { state: 'claimed', key: data } : { state: 'denied' };
}

export type CauseClaim = 'claimed' | 'denied' | 'error';

export async function claimCause(db: MailDb, userId: string, failure: PublishFailure): Promise<CauseClaim> {
  const { data, failed } = await rpc(db, 'claim_owner_alert', {
    p_user_id: userId,
    p_dedup_key: causeClaimKey(failure),
    p_window_days: CAUSE_CAP_WINDOW_DAYS,
  });
  if (failed) return 'error';
  return data === true ? 'claimed' : 'denied';
}

export async function recordSuppressed(db: MailDb, userId: string, failures: PublishFailure[]): Promise<string[]> {
  const keys: string[] = [];
  for (const failure of failures) {
    if (!isClassifiedFailure(failure)) continue;
    const key = suppressedKey(failure);
    keys.push(key);
    await rpc(db, 'record_owner_alert_suppressed', { p_user_id: userId, p_dedup_key: key });
  }
  return keys;
}

export async function listSuppressed(db: MailDb, userId: string): Promise<string[]> {
  const { data, failed } = await rpc(db, 'list_owner_alert_suppressed', { p_user_id: userId });
  if (failed || !Array.isArray(data)) return [];
  return data.filter((key): key is string => typeof key === 'string' && key !== '');
}

export async function clearSuppressed(db: MailDb, userId: string, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await rpc(db, 'clear_owner_alert_suppressed', { p_user_id: userId, p_keys: keys });
}

export function suppressedCauseSection(
  oldKeys: string[],
  newlySuppressed: PublishFailure[],
  allowed: PublishFailure[],
  names: Map<string, string>,
): string[] {
  const allowedKeys = new Set(allowed.map(failureCauseKey));
  const seen = new Set<string>();
  const lines: string[] = [];
  const causes: SuppressedCause[] = [
    ...oldKeys.flatMap((key) => {
      const parsed = parseSuppressedKey(key);
      return parsed === null ? [] : [parsed];
    }),
    ...newlySuppressed.map((failure) => ({
      key: suppressedKey(failure),
      provider: failure.provider,
      accountId: failure.accountId,
      code: failureCode(failure),
    })),
  ];
  for (const cause of causes) {
    const causeKey = `${cause.provider}\u0000${cause.accountId}\u0000${cause.code}`;
    if (seen.has(causeKey) || allowedKeys.has(causeKey)) continue;
    seen.add(causeKey);
    const label = isSocialProvider(cause.provider) ? PROVIDER_LABELS[cause.provider] : cause.provider;
    const who = names.get(`${cause.provider}\u0000${cause.accountId}`) ?? (cause.accountId === '' ? label : cause.accountId);
    lines.push(`${label} — ${who} — ${providerFailureNotice(cause.provider, cause.code)}`);
  }
  return lines.length === 0 ? [] : ['Also still failing (not emailed again):', ...lines];
}
