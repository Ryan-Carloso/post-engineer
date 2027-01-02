const PUBLISHED_MEDIA_RETENTION_DAYS = 1;
const PUBLISHED_MEDIA_RETENTION_MS = PUBLISHED_MEDIA_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export const FAILED_MEDIA_RETENTION_DAYS = 7;
const FAILED_MEDIA_RETENTION_MS = FAILED_MEDIA_RETENTION_DAYS * 24 * 60 * 60 * 1000;

interface OutcomeStatus {
  status?: unknown;
  retryAt?: unknown;
}

const PARKED_RETRY_LEASE_MS = 30 * 60 * 1000;

function isParkedFarRetry(status: string, outcomes: unknown, publishNotBefore: string | null, now: Date): boolean {
  if (status !== 'publishing' || publishNotBefore === null) return false;
  const notBefore = Date.parse(publishNotBefore);
  if (Number.isNaN(notBefore) || notBefore <= now.getTime() + PARKED_RETRY_LEASE_MS) return false;
  const list = outcomeList(outcomes);
  if (!list.some((outcome) => outcome.status === 'retrying')) return false;
  return list.every((outcome) => {
    if (outcome.status === 'published') return true;
    if (outcome.status !== 'retrying' || typeof outcome.retryAt !== 'string') return false;
    const retryAt = Date.parse(outcome.retryAt);
    return !Number.isNaN(retryAt) && retryAt > now.getTime();
  });
}

function outcomeList(outcomes: unknown): OutcomeStatus[] {
  if (!Array.isArray(outcomes)) return [];
  return outcomes.filter((item): item is OutcomeStatus => typeof item === 'object' && item !== null);
}

export function allAccountsPublished(outcomes: unknown): boolean {
  const list = outcomeList(outcomes);
  return list.length > 0 && list.every((outcome) => outcome.status === 'published');
}

function isRetryableSlot(status: string, outcomes: unknown): boolean {
  if (status === 'failed') return true;
  return status === 'published' && outcomeList(outcomes).some((outcome) => outcome.status === 'failed');
}

export type SlotRetryState = 'available' | 'media_expired' | null;

export function slotRetryState(
  status: string,
  outcomes: unknown,
  mediaExpiresAt: string | null,
  now: Date,
  publishNotBefore: string | null = null,
  mediaMissing = false,
): SlotRetryState {
  if (!isRetryableSlot(status, outcomes) && !isParkedFarRetry(status, outcomes, publishNotBefore, now)) return null;
  if (mediaMissing) return 'media_expired';
  if (mediaExpiresAt === null) return 'media_expired';
  const expires = Date.parse(mediaExpiresAt);
  return !Number.isNaN(expires) && expires > now.getTime() ? 'available' : 'media_expired';
}

export function publishedMediaExpiresAt(now: Date): string {
  return new Date(now.getTime() + PUBLISHED_MEDIA_RETENTION_MS).toISOString();
}

export function failedMediaExpiresAt(now: Date): string {
  return new Date(now.getTime() + FAILED_MEDIA_RETENTION_MS).toISOString();
}
