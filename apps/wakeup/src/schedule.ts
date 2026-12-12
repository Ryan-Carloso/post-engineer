const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

export const RETRY_BACKOFF_MS: readonly number[] = [30 * SECOND, 2 * MINUTE, 10 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR];

export function retryDelayMs(attempt: number): number {
  return RETRY_BACKOFF_MS[Math.min(attempt, RETRY_BACKOFF_MS.length) - 1];
}

export const DELIVERY_TIMEOUT_MS = 30 * SECOND;

const PERMANENT_FAILURE_STATUS = 400;

export type DeliveryOutcome = 'delivered' | 'permanent' | 'retry';

export function classifyStatus(status: number): DeliveryOutcome {
  if (status >= 200 && status < 300) return 'delivered';
  if (status === PERMANENT_FAILURE_STATUS) return 'permanent';
  return 'retry';
}
