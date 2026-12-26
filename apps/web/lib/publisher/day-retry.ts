import { runAfterResponse } from '@/lib/after-response';
import { logger } from '@/lib/logger';
import { MAX_PUBLISH_ATTEMPTS, SLOT_PUBLISHING } from '@/lib/publisher/constants';
import { classifiedFailureFields, publishFailedProperties } from '@/lib/publisher/events';
import { stampRetryEvent } from '@/lib/publisher/outcomes';
import { failedOutcomes, type PublishSlotDeps } from '@/lib/publisher/publish-slot';
import { scrubErrorText } from '@/lib/publisher/scrub-error';
import type { AccountPublishResult } from '@/lib/publisher/publish-accounts';
import type { PublishSlot } from '@/lib/publisher/types';

const DAY_RETRY_DELAY_MS = 24 * 60 * 60 * 1000;

export async function scheduleDayRetry(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  result: AccountPublishResult,
  dayRetryUsed: boolean,
): Promise<boolean> {
  if (dayRetryUsed || result.outcomes.length === 0) return false;
  const exhausted = result.outcomes.filter((outcome) => outcome.status === 'failed' && outcome.code === 'retries_exhausted');
  if (exhausted.length === 0) return false;
  if (result.outcomes.some((outcome) => outcome.status !== 'failed' || outcome.code !== 'retries_exhausted')) return false;
  const failures = failedOutcomes(result.outcomes);
  const retryAt = new Date(deps.clock().getTime() + DAY_RETRY_DELAY_MS).toISOString();
  for (const outcome of exhausted) {
    outcome.status = 'retrying';
    outcome.code = 'transient';
    outcome.attempts = MAX_PUBLISH_ATTEMPTS - 1;
    outcome.retryAt = retryAt;
    stampRetryEvent(outcome, retryAt);
    outcome.dayRetryUsed = true;
    outcome.requiresUser = false;
    outcome.notice = null;
  }
  await deps.store.updateSlot(slot.id, {
    status: SLOT_PUBLISHING,
    publish_not_before: retryAt,
    publish_outcomes: result.outcomes,
    publish_attempts: result.maxAttempts,
  });
  await keepMediaForRetry(deps, slot.id);
  deps.track(
    'video_publish_failed',
    publishFailedProperties(slot, result.failureReason, {
      retryable: true,
      attempts: result.maxAttempts,
      ...classifiedFailureFields(result.outcomes, true),
    }),
  );
  await runAfterResponse('owner retry mail', () =>
    deps.mailRetrying({
      userId: slot.userId,
      slotId: slot.id,
      title: slot.title === null ? '' : slot.title,
      reason: scrubErrorText(result.failureReason, 200),
      persona: slot.schedule.personaName,
      failures,
      retryAt,
    }),
  );
  return true;
}

export async function keepMediaForRetry(deps: PublishSlotDeps, slotId: string): Promise<void> {
  try {
    await deps.store.retainSlotMedia(slotId, deps.clock());
  } catch (error) {
    logger.error('[publisher] failed slot media could not be kept for a retry', error, { slotId });
  }
}

