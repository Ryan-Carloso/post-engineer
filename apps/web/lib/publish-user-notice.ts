import { PROVIDER_LABELS } from '@/lib/account-options';
import { MAX_PUBLISH_ATTEMPTS } from '@/lib/publisher/constants';
import { scrubSecretValues } from '@/lib/scrub-error-text';
import { isUserAccountErrorCode, type UserAccountErrorCode } from '@/lib/upload/account-error-codes';

type PublishUserNoticeCode = UserAccountErrorCode | TerminalUserActionCode;

export interface PublishUserNotice {
  provider: string;
  accountId: string;
  code: PublishUserNoticeCode;
  requiresUser: true;
  notice: string;
}

const TERMINAL_USER_ACTION_CODES = ['publish_unknown', 'retries_exhausted'] as const;
type TerminalUserActionCode = (typeof TERMINAL_USER_ACTION_CODES)[number];

function isUserActionCode(code: string): code is PublishUserNoticeCode {
  return (
    isUserAccountErrorCode(code) || (TERMINAL_USER_ACTION_CODES as readonly string[]).includes(code)
  );
}

export interface PublishProviderFailure {
  provider: string;
  accountId: string;
  code: string;
  status: 'failed' | 'retrying' | 'published';
  requiresUser: boolean;
  notice: string;
  detail?: string;
  nextRetryAt?: string;
}

export interface RetrySchedule {
  nextRetryAt: string | null;
  retryNotice: string | null;
}

const FAR_RETRY_MS = 60 * 60 * 1000;

function retryAtOf(row: Record<string, unknown>): string | null {
  const retryAt = textOf(row.retryAt);
  if (retryAt === '' || Number.isNaN(Date.parse(retryAt))) return null;
  return retryAt;
}

function retryWarningNotice(nextRetryAt: string, now: Date): string | null {
  const waitMs = Date.parse(nextRetryAt) - now.getTime();
  if (Number.isNaN(waitMs) || waitMs <= FAR_RETRY_MS) return null;
  const hours = Math.round(waitMs / (60 * 60 * 1000));
  return (
    `Automatic retry is scheduled for ${nextRetryAt}, about ${hours} hours from now. ` +
    'Warn the user about this wait instead of letting them expect it sooner; no action is needed.'
  );
}

function retryingRetryAts(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const candidates: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const row: Record<string, unknown> = { ...item };
    if (row.status !== 'retrying') continue;
    const retryAt = retryAtOf(row);
    if (retryAt !== null) candidates.push(retryAt);
  }
  return candidates;
}

export function retryScheduleFromOutcomes(raw: unknown, now: Date, publishNotBefore?: unknown): RetrySchedule {
  const candidates = retryingRetryAts(raw);
  if (candidates.length === 0 && typeof publishNotBefore === 'string' && publishNotBefore !== '') {
    if (!Number.isNaN(Date.parse(publishNotBefore))) candidates.push(publishNotBefore);
  }
  candidates.sort();
  const nextRetryAt = candidates[0] ?? null;
  const retryNotice = nextRetryAt === null ? null : retryWarningNotice(nextRetryAt, now);
  return { nextRetryAt, retryNotice };
}

export function providerLabel(provider: string): string {
  const match = Object.entries(PROVIDER_LABELS).find(([key]) => key === provider);
  return match === undefined ? provider : match[1];
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function uploadLimitNotice(provider: string, exhausted: boolean): string {
  const label = providerLabel(provider);
  const base = `${label} did not publish because the account hit an upload or rate limit. This usually clears on its own.`;
  if (!exhausted) return base;
  return `${base} Automatic retries are finished; schedule the post again later.`;
}

export function rcQuotaNotice(provider: string, exhausted = false): string {
  const label = providerLabel(provider);
  const base = `${label} did not publish because the Hive account does not have enough RC mana right now.`;
  if (!exhausted) {
    return (
      `${base} ` +
      'RC mana regenerates on its own, so this post will resume automatically; powering up HIVE is optional and no action is needed.'
    );
  }
  return (
    `${base} Automatic retries are finished; ` +
    'power up HIVE or wait for RC mana to regenerate, then schedule the post again.'
  );
}

export function publishedLateNotice(provider: string): string {
  const label = providerLabel(provider);
  return (
    `${label} published this video after the scheduled time. ` +
    'The original time had already passed, so it went out as soon as the upload succeeded.'
  );
}

function providerUnavailableNotice(provider: string, label: string): string {
  if (provider === 'wordpress') {
    return (
      `${label} could not be reached at the configured site URL or its API is blocked. ` +
      'Only you can fix it: check the site URL and that the REST API is enabled and not blocked, then retry the post.'
    );
  }
  return (
    `${label} could not be reached. ` +
    'Only you can fix it: check the account connection with the provider, then retry the post.'
  );
}

function appTrialNotice(label: string): string {
  return (
    `${label} did not publish this post because the app connected to ${label} only has Trial access, which cannot create posts. ` +
    `Whoever manages the app must request Standard access in the ${label} developer portal. Reconnecting the account does not help.`
  );
}

function publicationNotice(label: string, code: string): string | null {
  if (code === 'provider_plan_required') {
    return (
      `${label} did not publish this post because the publication does not have an active Hashnode Pro plan. ` +
      'Activate Hashnode Pro on the publication, then schedule the post again.'
    );
  }
  if (code === 'publication_permission_denied') {
    return (
      `${label} did not publish this post because this account does not have permission to publish in the publication. ` +
      'Ask the publication owner for publish access or connect a publication where you can publish.'
    );
  }
  if (code === 'publication_not_found') {
    return (
      `${label} did not publish this post because the publication could not be found. ` +
      'Reconnect the Hashnode account and choose an existing Pro publication.'
    );
  }
  return null;
}

export function providerFailureNotice(provider: string, code: string, exhausted = false): string {
  const label = providerLabel(provider);
  if (code === 'retries_exhausted') return `${label} did not publish after ${MAX_PUBLISH_ATTEMPTS} attempts.`;
  if (code === 'upload_limit') return uploadLimitNotice(provider, exhausted);
  if (code === 'rc_quota') return rcQuotaNotice(provider, exhausted);
  if (code === 'published_late') return publishedLateNotice(provider);
  if (code === 'access_lapsed_kept') {
    return (
      `${label} did not publish this post because the access for this account ended. ` +
      `The scheduled item could not be removed from ${label}: delete it there before scheduling it again.`
    );
  }
  if (code === 'access_lapsed_removed') {
    return (
      `${label} did not publish this post because the access for this account ended. ` +
      `The scheduled item was removed from ${label}: restore access and schedule the post again.`
    );
  }
  if (code === 'content_rejected') {
    return (
      `${label} rejected this post. The content or the media needs a change before it can be published. ` +
      'Only you can fix it.'
    );
  }
  if (code === 'endpoint_unavailable') {
    return (
      `${label} did not publish because its API address is unavailable or refused publishing. ` +
      'Check the account instance URL or reconnect the account.'
    );
  }
  if (code === 'account_suspended') {
    return (
      `${label} account is suspended, so this post did not publish. ` +
      'Check the account status with the provider; publishing resumes once the suspension is lifted.'
    );
  }
  if (code === 'insufficient_scopes') {
    return (
      `${label} account is missing permissions, so this post did not publish. ` +
      'Reconnect the account and accept every permission requested.'
    );
  }
  if (code === 'invalid_site_url') {
    return (
      `${label} did not publish because its saved site URL or API path does not point to the provider's API. ` +
      `Reconnect ${label} with the correct Admin API URL.`
    );
  }
  if (code === 'permission_denied') {
    return (
      `${label} refused this post because the connected user does not have permission to publish or upload media. ` +
      'Only you can fix it: check the account role and permissions on the provider, then retry the post.'
    );
  }
  if (code === 'provider_unavailable') return providerUnavailableNotice(provider, label);
  if (code === 'provider_app_trial') return appTrialNotice(label);
  const publication = publicationNotice(label, code);
  if (publication !== null) return publication;
  return `${label} did not publish.`;
}

function failureNotice(provider: string, code: string, stored: string, exhausted = false): string {
  if (code === 'upload_limit' || code === 'rc_quota') return providerFailureNotice(provider, code, exhausted);
  if (stored) return stored;
  return providerFailureNotice(provider, code, exhausted);
}

function presentedRequiresUser(code: string, stored: unknown, status: unknown): boolean {
  if (status === 'failed' && (code === 'retries_exhausted' || code === 'upload_limit' || code === 'rc_quota')) return true;
  if (code === 'rc_quota') return false;
  if (code === 'publish_unknown') return true;
  if (code === 'content_rejected') return true;
  if (code === 'endpoint_unavailable') return true;
  if (code === 'account_suspended' || code === 'insufficient_scopes' || code === 'invalid_site_url') return true;
  if (code === 'permission_denied' || code === 'provider_unavailable') return true;
  if (
    code === 'account_suspended' ||
    code === 'insufficient_scopes' ||
    code === 'provider_plan_required' ||
    code === 'provider_app_trial' ||
    code === 'publication_permission_denied' ||
    code === 'publication_not_found'
  ) {
    return true;
  }
  if (code === 'access_lapsed_removed' || code === 'access_lapsed_kept') return true;
  return stored === true && isUserActionCode(code);
}

function publishedLateFailure(row: Record<string, unknown>): PublishProviderFailure | null {
  const warnings = Array.isArray(row.warnings) ? row.warnings : [];
  if (row.status !== 'published' || !warnings.includes('published_late')) return null;
  const provider = textOf(row.provider);
  const accountId = textOf(row.accountId);
  return {
    provider,
    accountId,
    code: 'published_late',
    status: 'published',
    requiresUser: false,
    notice: scrubSecretValues(failureNotice(provider, 'published_late', textOf(row.notice))),
  };
}

function presentedCode(row: Record<string, unknown>): string {
  const code = textOf(row.code);
  if (code !== 'access_lapsed') return code;
  const native = row.native;
  const nativeStatus =
    typeof native === 'object' && native !== null ? textOf((native as Record<string, unknown>).status) : '';
  return nativeStatus === 'out_of_sync' ? 'access_lapsed_kept' : 'access_lapsed_removed';
}

interface PresentedFailure {
  key: string;
  userNotice: PublishUserNotice | null;
  failure: PublishProviderFailure;
}

function presentedFailure(row: Record<string, unknown>, now: Date): PresentedFailure | null {
  const retryingUploadLimit = row.status === 'retrying' && (row.code === 'upload_limit' || row.code === 'rc_quota');
  const retryingDayRetry = row.status === 'retrying' && row.dayRetryUsed === true;
  if (row.status !== 'failed' && !retryingUploadLimit && !retryingDayRetry) return null;
  const provider = textOf(row.provider);
  const accountId = textOf(row.accountId);
  const code = retryingDayRetry ? 'retries_exhausted' : presentedCode(row);
  const nextRetryAt = row.status === 'retrying' ? retryAtOf(row) : null;
  const baseNotice = retryingDayRetry
    ? providerFailureNotice(provider, 'retries_exhausted')
    : failureNotice(provider, code, textOf(row.notice), row.status === 'failed');
  const warning = nextRetryAt === null ? null : retryWarningNotice(nextRetryAt, now);
  const notice = scrubSecretValues(warning === null ? baseNotice : `${baseNotice} ${warning}`);
  const requiresUser = presentedRequiresUser(code, row.requiresUser, row.status);
  const userNotice =
    requiresUser && isUserActionCode(code) ? { provider, accountId, code, requiresUser: true as const, notice } : null;
  const rawDetail = textOf(row.detail) !== '' ? textOf(row.detail) : textOf(row.error);
  const detail = scrubSecretValues(rawDetail);
  const status = retryingUploadLimit || retryingDayRetry ? 'retrying' : 'failed';
  const failure: PublishProviderFailure = { provider, accountId, code, status, requiresUser, notice };
  if (detail !== '') failure.detail = detail;
  if (nextRetryAt !== null) failure.nextRetryAt = nextRetryAt;
  return { key: `${provider}:${accountId}:${code}`, userNotice, failure };
}

export function noticesFromOutcomes(raw: unknown, now: Date = new Date()): {
  userNotices: PublishUserNotice[];
  providerFailures: PublishProviderFailure[];
} {
  const userNotices: PublishUserNotice[] = [];
  const providerFailures: PublishProviderFailure[] = [];
  if (!Array.isArray(raw)) return { userNotices, providerFailures };
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const row: Record<string, unknown> = { ...item };
    const late = publishedLateFailure(row);
    if (late !== null) {
      const key = `${late.provider}:${late.accountId}:${late.code}`;
      if (!seen.has(key)) {
        seen.add(key);
        providerFailures.push(late);
      }
      continue;
    }
    const presented = presentedFailure(row, now);
    if (presented === null || seen.has(presented.key)) continue;
    seen.add(presented.key);
    if (presented.userNotice !== null) userNotices.push(presented.userNotice);
    providerFailures.push(presented.failure);
  }
  return { userNotices, providerFailures };
}

export function presentPublishRow(row: Record<string, unknown>, now: Date = new Date()): Record<string, unknown> {
  const { publish_outcomes: outcomes, publish_not_before: publishNotBefore, ...rest } = row;
  if (typeof rest.error === 'string') rest.error = scrubSecretValues(rest.error);
  const { userNotices, providerFailures } = noticesFromOutcomes(outcomes, now);
  if (userNotices.length > 0) rest.userNotices = userNotices;
  if (providerFailures.length > 0) rest.providerFailures = providerFailures;
  const schedule = retryScheduleFromOutcomes(outcomes, now, rest.status === 'publishing' ? publishNotBefore : undefined);
  if (schedule.nextRetryAt !== null) rest.nextRetryAt = schedule.nextRetryAt;
  if (schedule.retryNotice !== null) rest.retryNotice = schedule.retryNotice;
  return rest;
}

export const USER_NOTICE_OUTCOME_FILTER = JSON.stringify([{ requiresUser: true }]);

export const PUBLISHING_OUTCOME_OR_FILTER =
  `publish_outcomes.cs.${USER_NOTICE_OUTCOME_FILTER},publish_outcomes.cs.[{"code":"upload_limit"}],publish_outcomes.cs.[{"code":"rc_quota"}]`;

function slotAtOf(row: Record<string, unknown>): string {
  return textOf(row.slot_at);
}

export function mergeBySlotAt(
  first: Record<string, unknown>[],
  second: Record<string, unknown>[],
  limit: number,
): Record<string, unknown>[] {
  return [...first, ...second]
    .sort((a, b) => (slotAtOf(a) < slotAtOf(b) ? -1 : slotAtOf(a) > slotAtOf(b) ? 1 : 0))
    .slice(0, limit);
}

export function presentPublishRows(rows: unknown): Record<string, unknown>[] {
  if (!Array.isArray(rows)) return [];
  const presented: Record<string, unknown>[] = [];
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue;
    presented.push(presentPublishRow({ ...row }));
  }
  return presented;
}
