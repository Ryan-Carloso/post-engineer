import { logger } from '@/lib/logger';
import type { PublishContentRejected } from '@/lib/upload/publish-content';
import { failOutcome, providerFailureState } from '@/lib/publisher/outcomes';
import { diagnosticOf, scrubErrorText } from '@/lib/publisher/scrub-error';
import type { AccountOutcome } from '@/lib/publisher/types';
import type { ProviderRound } from '@/lib/publisher/provider-round';

export interface PublishFailureMeta {
  detail: string | null;
  retryAfterSeconds: number | null;
  remoteTerminal: boolean;
}

export function publishFailureMeta(cause: unknown): PublishFailureMeta {
  if (typeof cause !== 'object' || cause === null) {
    return { detail: null, retryAfterSeconds: null, remoteTerminal: false };
  }
  const record = cause as { detail?: unknown; retryAfterSeconds?: unknown; remoteTerminal?: unknown };
  return {
    detail: typeof record.detail === 'string' ? record.detail : null,
    retryAfterSeconds:
      typeof record.retryAfterSeconds === 'number' && Number.isFinite(record.retryAfterSeconds)
        ? record.retryAfterSeconds
        : null,
    remoteTerminal: record.remoteTerminal === true,
  };
}

export function notePublishRejection(
  round: ProviderRound,
  provider: string,
  started: AccountOutcome[],
  publishResult: PublishContentRejected,
  now: Date,
): void {
  const meta = publishFailureMeta(publishResult.cause);
  const rawDetail = publishResult.detail ?? meta.detail;
  const detail = rawDetail === null ? null : scrubErrorText(rawDetail, 500);
  const retryAfterSeconds = publishResult.retryAfterSeconds ?? meta.retryAfterSeconds;
  const remoteTerminal = meta.remoteTerminal;
  for (const outcome of started) {
    failOutcome(outcome, publishResult.error, publishResult.errorCode, now, detail, retryAfterSeconds, remoteTerminal);
  }
  round.result.providerFailures.push({
    provider,
    status: publishResult.status,
    message: '',
    code: publishResult.errorCode,
    ...providerFailureState(started),
    ...(detail === null || detail.trim() === '' ? {} : { detail }),
  });
  round.noteError(publishResult.error);
  logger.warn('[publisher] provider publish rejected', {
    slotId: round.slot.id,
    provider,
    status: publishResult.status,
    reason: diagnosticOf(publishResult.cause),
  });
}
