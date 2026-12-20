import { logger } from '@/lib/logger';
import { BINDING_RETRY_DELAY_SECONDS, MAX_PUBLISH_ATTEMPTS } from '@/lib/publisher/constants';
import type { AccountPublishLimits } from '@/lib/publisher/account-limits';
import { errorMessageOf, scrubErrorText } from '@/lib/publisher/scrub-error';
import type { PublisherStore } from '@/lib/publisher/store-types';
import type { PublishSlot } from '@/lib/publisher/types';

interface PlanDeps {
  store: PublisherStore;
}

interface PlanFailure {
  failure: string;
  attempts?: number;
}

export type PlanCheck =
  | { status: 'ok'; accountLimits: Record<string, AccountPublishLimits> }
  | { status: 'deferred' }
  | ({ status: 'failed' } & PlanFailure);

interface ReadFailureCopy {
  logMessage: string;
  failureDescription: string;
}

async function deferOnReadFailure(
  deps: PlanDeps,
  slot: PublishSlot,
  error: unknown,
  now: Date,
  copy: ReadFailureCopy,
): Promise<PlanCheck> {
  const reason = scrubErrorText(errorMessageOf(error), 200);
  const attempts = slot.attempts + 1;
  if (attempts > MAX_PUBLISH_ATTEMPTS) {
    return {
      status: 'failed',
      failure: `${copy.failureDescription} could not be read after ${MAX_PUBLISH_ATTEMPTS} retries: ${reason}`,
      attempts,
    };
  }
  logger.warn(`[publisher] ${copy.logMessage}, leaving the slot for the next tick`, {
    slotId: slot.id,
    attempts,
    reason,
  });
  await deps.store.updateSlot(slot.id, {
    publish_not_before: new Date(now.getTime() + BINDING_RETRY_DELAY_SECONDS * 1000).toISOString(),
    publish_attempts: attempts,
  });
  return { status: 'deferred' };
}

export function bindingReadFailed(
  deps: PlanDeps,
  slot: PublishSlot,
  error: unknown,
  now: Date,
): Promise<PlanCheck> {
  return deferOnReadFailure(deps, slot, error, now, {
    logMessage: 'binding read failed',
    failureDescription: "the persona's bound accounts",
  });
}

export function uploadFactsReadFailed(
  deps: PlanDeps,
  slot: PublishSlot,
  error: unknown,
  now: Date,
): Promise<PlanCheck> {
  return deferOnReadFailure(deps, slot, error, now, {
    logMessage: 'upload media facts read failed',
    failureDescription: 'the upload media facts',
  });
}
