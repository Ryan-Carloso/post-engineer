import 'server-only';

import { runAfterResponse } from '@/lib/after-response';
import type { AlarmDeps } from '@/lib/dispatch/alarm-sync';
import { runActivityHookWith, type ActivityHookDeps } from '@/lib/dispatch/activity-hook';
import { createActivityHookStore } from '@/lib/dispatch/activity-store';
import { isWakeupDispatch } from '@/lib/dispatch/config';
import { createSlotDispatchStore, defaultWakeupClient } from '@/lib/dispatch/dispatch';
import { syncSlotsDispatchWith } from '@/lib/dispatch/slot-dispatch';
import { syncTokenAlarmWith } from '@/lib/dispatch/token-alarm';
import { seedNativeSlots } from '@/lib/native/seed-wiring';
import { trackApiEventAs } from '@/lib/analytics';
import { logger } from '@/lib/logger';
import { syncMetricsAlarm } from '@/lib/metrics/metrics-alarm';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

export const ACTIVITY_LOCAL_MEMO_MS = 5 * 60 * 1000;
const ACTIVITY_LOCAL_MEMO_MAX_USERS = 1_000;

const recentAttempts = new Map<string, number>();

function attemptedRecently(userId: string, now: number): boolean {
  const last = recentAttempts.get(userId);
  if (last !== undefined && now - last < ACTIVITY_LOCAL_MEMO_MS) return true;
  if (recentAttempts.size >= ACTIVITY_LOCAL_MEMO_MAX_USERS) recentAttempts.clear();
  recentAttempts.set(userId, now);
  return false;
}

function activityDeps(userId: string): ActivityHookDeps {
  const supabase = createSupabaseServiceClient();
  const wakeup = defaultWakeupClient();
  const clock = (): Date => new Date();
  const alarms: AlarmDeps = { supabase, wakeup, logger, clock };
  const slots = { store: createSlotDispatchStore(supabase), wakeup, clock, logger };
  return {
    store: createActivityHookStore(supabase),
    seedNative: (slotIds) => seedNativeSlots(slotIds),
    syncSlots: (slotIds) => syncSlotsDispatchWith(slots, slotIds),
    syncToken: (accountId, expiresAt, provider) => syncTokenAlarmWith(alarms, accountId, expiresAt, provider),
    syncMetrics: (userId) => syncMetricsAlarm(userId),
    clock,
    logger,
    track: (event, properties) => trackApiEventAs(userId, event, properties),
  };
}

export async function runUserActivity(userId: string): Promise<void> {
  if (!isWakeupDispatch() || attemptedRecently(userId, Date.now())) return;
  let deps: ActivityHookDeps;
  try {
    deps = activityDeps(userId);
  } catch (error) {
    logger.warn('[activity] activity hook skipped: wake-up dispatch is not configured', {
      user_id: userId,
      error: error instanceof Error ? error.message : 'unknown error',
    });
    return;
  }
  await runActivityHookWith(deps, userId);
}

export function onUserActivity(userId: string): Promise<void> {
  if (!isWakeupDispatch()) return Promise.resolve();
  return runAfterResponse('user activity hook', () => runUserActivity(userId));
}
