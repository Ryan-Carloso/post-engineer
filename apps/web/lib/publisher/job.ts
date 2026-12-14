import 'server-only';

import { logger } from '@/lib/logger';
import { publishContent } from '@/lib/upload/publish-content';
import { ATTEMPT_LEASE_SECONDS, PUBLISH_DUE_MAX_SLOTS_PER_TICK, PUBLISH_DUE_TICK_BUDGET_MS } from '@/lib/publisher/constants';
import { createPublishLedgerClient } from '@/lib/upload/publish-ledger';
import { renewPublishLedger } from '@/lib/upload/publish-ledger-renewal';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { schedulerStartedMessage, sendDiscord } from '@/lib/publisher/discord';
import { trackPublishEvent } from '@/lib/publisher/events';
import { createOutageTracker, isConnectionFailure } from '@/lib/publisher/outage';
import { notifyPublishFailed, notifyPublishPartial, notifyPublishRetrying, notifyThumbnailNotApplied } from '@/lib/publisher/owner-mail';
import { failSlotPermanently, publishSlot, type PublishSlotDeps } from '@/lib/publisher/publish-slot';
import { runPublishDue } from '@/lib/publisher/run-due';
import { createNativePublisherDeps } from '@/lib/publisher/native-wiring';
import { createPublisherStore } from '@/lib/publisher/store';
import { syncMetricsAlarm } from '@/lib/metrics/metrics-alarm';

const outage = createOutageTracker(logger);

export function createPublishSlotDeps(clock: () => Date = () => new Date()): PublishSlotDeps {
  const store = createPublisherStore();
  return {
    store,
    publish: publishContent,
    clock,
    track: trackPublishEvent,
    discord: (message) => sendDiscord(message),
    mailFailed: (mail) => notifyPublishFailed(mail),
    mailPartial: (mail) => notifyPublishPartial(mail),
    mailThumbnail: (mail) => notifyThumbnailNotApplied(mail),
    mailRetrying: (mail) => notifyPublishRetrying(mail),
    newLogId: () => logger.generateLogId(),
    onPublished: (userId) => syncMetricsAlarm(userId),
    leaseSeconds: ATTEMPT_LEASE_SECONDS,
    native: createNativePublisherDeps(clock, store),
    syncDispatch: syncSlotDispatch,
    renewLedger: (input) => renewPublishLedger(createPublishLedgerClient(), input),
  };
}

export async function runPublishDueTick(): Promise<void> {
  const clock = (): Date => new Date();
  const deps = createPublishSlotDeps(clock);
  const store = deps.store;
  try {
    await runPublishDue({
      store,
      publishSlot: (slot) => publishSlot(deps, slot),
      failSlot: (slot, reason) => failSlotPermanently(deps, slot, reason),
      clock,
      logger,
      maxSlots: PUBLISH_DUE_MAX_SLOTS_PER_TICK,
      budgetMs: PUBLISH_DUE_TICK_BUDGET_MS,
      leaseSeconds: ATTEMPT_LEASE_SECONDS,
    });
    outage.recovered(clock());
  } catch (error) {
    if (!isConnectionFailure(error)) throw error;
    outage.report(error, clock());
  }
}

export function announcePublishScheduler(): void {
  void sendDiscord(schedulerStartedMessage());
}
