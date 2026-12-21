import {
  MAX_PUBLISH_ATTEMPTS,
  PUBLISH_RETRY_DELAY_SECONDS,
  UPLOAD_LIMIT_RETRY_DELAY_SECONDS,
} from '@/lib/publisher/constants';

const MAX_RETRY_AFTER_SECONDS = 24 * 60 * 60;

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
];

export interface FailureDisposition {
  code: string;
  requiresUser: boolean;
  retry: 'backoff' | 'later' | 'none';
}

export function failureDisposition(errorCode: string | null): FailureDisposition {
  const code = errorCode === null ? '' : errorCode.trim();
  if (code === 'upload_limit') return { code, requiresUser: false, retry: 'later' };
  if (code === 'content_rejected') return { code, requiresUser: true, retry: 'none' };
  if (USER_CODES.includes(code) || code === 'publish_unknown' || code === 'endpoint_unavailable') {
    return { code, requiresUser: true, retry: 'none' };
  }
  if (code === 'publish_rejected' || code === 'publish_in_progress' || code === 'retries_exhausted') {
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

function retryDelay(disposition: FailureDisposition, attempts: number): number | null {
  if (disposition.retry === 'later') return delayAt(UPLOAD_LIMIT_RETRY_DELAY_SECONDS, attempts);
  return delayAt(PUBLISH_RETRY_DELAY_SECONDS, attempts);
}

export function decidePublishRetry(
  errorCode: string | null,
  attempts: number,
  retryAfterSeconds?: number | null,
): PublishRetryDecision {
  const disposition = failureDisposition(errorCode);
  if (disposition.retry === 'none') {
    return {
      action: 'fail',
      delaySeconds: null,
      code: disposition.code,
      requiresUser: disposition.requiresUser,
      exhausted: false,
    };
  }
  const delay = retryDelay(disposition, attempts);
  if (delay === null) {
    const code = disposition.retry === 'later' ? 'upload_limit' : 'retries_exhausted';
    return { action: 'fail', delaySeconds: null, code, requiresUser: false, exhausted: true };
  }
  const retryAfter =
    typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0
      ? Math.min(Math.ceil(retryAfterSeconds), MAX_RETRY_AFTER_SECONDS)
      : null;
  const delaySeconds = retryAfter !== null && retryAfter > delay ? retryAfter : delay;
  return {
    action: disposition.retry === 'later' ? 'later' : 'backoff',
    delaySeconds,
    code: disposition.code,
    requiresUser: false,
    exhausted: false,
  };
}

export function nextDelaySeconds(attempts: number): number | null {
  return delayAt(PUBLISH_RETRY_DELAY_SECONDS, attempts);
}
