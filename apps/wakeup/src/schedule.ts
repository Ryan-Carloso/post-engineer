const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

export const RETRY_BACKOFF_MS: readonly number[] = [30 * SECOND, 2 * MINUTE, 10 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR];

export const MAX_RETRY_ATTEMPTS = RETRY_BACKOFF_MS.length;

export const DELIVERY_TIMEOUT_MS = 30 * SECOND;

const PERMANENT_FAILURE_STATUSES = new Set([400, 401, 403, 404]);

export type DeliveryOutcome = 'delivered' | 'permanent' | 'retry';

export function classifyStatus(status: number): DeliveryOutcome {
  if (status >= 200 && status < 300) return 'delivered';
  if (PERMANENT_FAILURE_STATUSES.has(status)) return 'permanent';
  return 'retry';
}
