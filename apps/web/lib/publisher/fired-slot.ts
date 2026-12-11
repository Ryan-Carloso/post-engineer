import 'server-only';

import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { logger } from '@/lib/logger';
import { createSlotClaimStore } from '@/lib/publisher/claim-store';
import {
  WAKEUP_ATTEMPT_LEASE_SECONDS,
  WAKEUP_CALL_DEADLINE_MS,
  WAKEUP_WORK_BUDGET_MS,
} from '@/lib/publisher/constants';
import { createPublishSlotDeps } from '@/lib/publisher/job';
import { failSlotPermanently, publishSlot } from '@/lib/publisher/publish-slot';
import type { RunOneDeps } from '@/lib/publisher/run-one';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

export function createRunOneDeps(): RunOneDeps {
  const clock = (): Date => new Date();
  const slotDeps = {
    ...createPublishSlotDeps(clock),
    workBudgetMs: WAKEUP_WORK_BUDGET_MS,
    callDeadlineMs: WAKEUP_CALL_DEADLINE_MS,
  };
  return {
    claims: createSlotClaimStore(createSupabaseServiceClient()),
    store: slotDeps.store,
    publishSlot: (slot) => publishSlot(slotDeps, slot),
    failSlot: (slot, reason) => failSlotPermanently(slotDeps, slot, reason),
    clock,
    logger,
    leaseSeconds: WAKEUP_ATTEMPT_LEASE_SECONDS,
    syncDispatch: syncSlotDispatch,
  };
}
