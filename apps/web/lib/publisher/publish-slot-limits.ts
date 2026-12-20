import { logger } from '@/lib/logger';
import { BINDING_RETRY_DELAY_SECONDS, MAX_PUBLISH_ATTEMPTS } from '@/lib/publisher/constants';
import { PublishPlanError } from '@/lib/publisher/plan';
import { errorMessageOf, scrubErrorText } from '@/lib/publisher/scrub-error';
import type { MastodonTextLimitsByAccount } from '@/lib/publisher/mastodon-limits';
import type { PublisherStore } from '@/lib/publisher/store-types';
import type { PublishSlot } from '@/lib/publisher/types';

interface PlanFailure {
  failure: string;
  attempts?: number;
}

export type PlanCheck = 'ok' | 'deferred' | PlanFailure;

export async function bindingReadFailed(
  store: PublisherStore,
  slot: PublishSlot,
  error: unknown,
  now: Date,
  subject: string,
): Promise<PlanCheck> {
  const reason = scrubErrorText(errorMessageOf(error), 200);
  const attempts = slot.attempts + 1;
  if (attempts > MAX_PUBLISH_ATTEMPTS) {
    return {
      failure: `${subject} could not be read after ${MAX_PUBLISH_ATTEMPTS} retries: ${reason}`,
      attempts,
    };
  }
  logger.warn(`[publisher] could not read ${subject}, leaving the slot for the next tick`, {
    slotId: slot.id,
    attempts,
    reason,
  });
  await store.updateSlot(slot.id, {
    publish_not_before: new Date(now.getTime() + BINDING_RETRY_DELAY_SECONDS * 1000).toISOString(),
    publish_attempts: attempts,
  });
  return 'deferred';
}

export type SlotLimitsLoad =
  | { status: 'ok'; limits: MastodonTextLimitsByAccount }
  | { status: 'deferred' }
  | { status: 'failure'; failure: string; attempts?: number };

export async function loadSlotMastodonLimits(
  store: PublisherStore,
  slot: PublishSlot,
  now: Date,
): Promise<SlotLimitsLoad> {
  if (!slot.schedule.providers.includes('mastodon') || store.mastodonTextLimits === undefined) {
    return { status: 'ok', limits: {} };
  }
  try {
    const limits = await store.mastodonTextLimits(slot.userId ?? slot.schedule.userId, slot.schedule.accountIds.mastodon);
    return { status: 'ok', limits };
  } catch (error) {
    if (error instanceof PublishPlanError) {
      return { status: 'failure', failure: error.message };
    }
    const check = await bindingReadFailed(store, slot, error, now, 'the Mastodon account limits');
    if (check === 'deferred') return { status: 'deferred' };
    if (check === 'ok') return { status: 'ok', limits: {} };
    return {
      status: 'failure',
      failure: check.failure,
      ...(check.attempts === undefined ? {} : { attempts: check.attempts }),
    };
  }
}
