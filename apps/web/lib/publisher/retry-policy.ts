import { MAX_PUBLISH_ATTEMPTS, MAX_RETRY_AFTER_SECONDS, PUBLISH_RETRY_DELAY_SECONDS, RC_QUOTA_MAX_WAIT_SECONDS, RC_QUOTA_RETRY_DELAY_SECONDS, UPLOAD_LIMIT_RETRY_DELAY_SECONDS } from '@/lib/publisher/constants';

const USER_CODES: readonly string[] = [
  'email_not_verified',
  'token_expired',
  'token_missing',
  'disconnected',
  'account_suspended',
  'insufficient_scopes',
  'invalid_site_url',
  'permission_denied',
  'provider_unavailable',
  'provider_plan_required',
  'provider_app_trial',
  'publication_permission_denied',
  'publication_not_found',
];

export interface FailureDisposition {
  code: string;
  requiresUser: boolean;
  retry: 'backoff' | 'later' | 'none';
}

export function failureDisposition(errorCode: string | null): FailureDisposition {
  const code = errorCode === null ? '' : errorCode.trim();
  if (code === 'upload_limit' || code === 'rc_quota') return { code, requiresUser: false, retry: 'later' };
  if (code === 'content_rejected') return { code, requiresUser: true, retry: 'none' };
  if (USER_CODES.includes(code) || code === 'publish_unknown' || code === 'endpoint_unavailable') {
    return { code, requiresUser: true, retry: 'none' };
  }
  if (code === 'retries_exhausted') return { code, requiresUser: true, retry: 'none' };
  if (code === 'publish_rejected' || code === 'publish_in_progress') {
    return { code, requiresUser: false, retry: 'none' };
  }
  return { code: 'transient', requiresUser: false, retry: 'backoff' };
}

function delayAt(schedule: readonly number[], attempts: number): number | null {
  if (attempts >= MAX_PUBLISH_ATTEMPTS) return null;
  const index = Math.max(attempts - 1, 0);
  const delay = schedule[Math.min(index, schedule.length - 1)];
  return delay === undefined ? null : delay;
}

export type PublishRetryDecision =
  | { action: 'backoff' | 'later'; delaySeconds: number; code: string; requiresUser: false; exhausted: false }
  | { action: 'fail'; delaySeconds: null; code: string; requiresUser: boolean; exhausted: boolean };

function retryDelay(
  disposition: FailureDisposition,
  attempts: number,
  retryAfterSeconds: number | undefined,
): number | null {
  if (disposition.retry === 'later') {
    const delay = delayAt(UPLOAD_LIMIT_RETRY_DELAY_SECONDS, attempts);
    if (delay === null) return null;
    if (retryAfterSeconds === undefined || !Number.isFinite(retryAfterSeconds) || retryAfterSeconds <= 0) {
      return delay;
    }
    return Math.max(delay, Math.min(Math.ceil(retryAfterSeconds), MAX_RETRY_AFTER_SECONDS));
  }
  const delay = delayAt(PUBLISH_RETRY_DELAY_SECONDS, attempts);
  if (delay === null) return null;
  if (retryAfterSeconds === undefined || !Number.isFinite(retryAfterSeconds) || retryAfterSeconds <= 0) {
    return delay;
  }
  return Math.max(delay, Math.min(Math.ceil(retryAfterSeconds), MAX_RETRY_AFTER_SECONDS));
}

export interface RcQuotaWait {
  now?: Date;
  rcQuotaFirstFailedAt?: string | null;
}

function rcQuotaWaitExceeded(wait: RcQuotaWait | undefined): boolean {
  if (wait?.now === undefined || wait.rcQuotaFirstFailedAt === undefined || wait.rcQuotaFirstFailedAt === null) return false;
  const firstFailedAt = Date.parse(wait.rcQuotaFirstFailedAt);
  if (Number.isNaN(firstFailedAt)) return false;
  return wait.now.getTime() - firstFailedAt >= RC_QUOTA_MAX_WAIT_SECONDS * 1000;
}

export function decidePublishRetry(
  errorCode: string | null,
  attempts: number,
  retryAfterSeconds?: number | null,
  quotaWait?: RcQuotaWait,
): PublishRetryDecision {
  const disposition = failureDisposition(errorCode);
  if (disposition.code === 'rc_quota') {
    if (rcQuotaWaitExceeded(quotaWait)) {
      return { action: 'fail', delaySeconds: null, code: disposition.code, requiresUser: true, exhausted: true };
    }
    return {
      action: 'later',
      delaySeconds: RC_QUOTA_RETRY_DELAY_SECONDS,
      code: disposition.code,
      requiresUser: false,
      exhausted: false,
    };
  }
  if (disposition.retry === 'none') {
    return {
      action: 'fail',
      delaySeconds: null,
      code: disposition.code,
      requiresUser: disposition.requiresUser,
      exhausted: false,
    };
  }
  const delay = retryDelay(disposition, attempts, retryAfterSeconds ?? undefined);
  if (delay === null) {
    const code = disposition.retry === 'later' ? 'upload_limit' : 'retries_exhausted';
    return { action: 'fail', delaySeconds: null, code, requiresUser: true, exhausted: true };
  }
  return {
    action: disposition.retry === 'later' ? 'later' : 'backoff',
    delaySeconds: delay,
    requiresUser: false,
    exhausted: false,
    code: disposition.code,
  };
}

export function nextDelaySeconds(attempts: number): number | null {
  return delayAt(PUBLISH_RETRY_DELAY_SECONDS, attempts);
}
