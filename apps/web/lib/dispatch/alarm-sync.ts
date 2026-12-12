import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { isWakeupDispatch } from '@/lib/dispatch/config';
import { defaultWakeupClient } from '@/lib/dispatch/dispatch';
import type { WakeupClient } from '@/lib/dispatch/wakeup-client';
import { logger } from '@/lib/logger';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

export type AlarmSyncResult = 'interval' | 'scheduled' | 'none' | 'failed';

export type AlarmTime = string | Date | null;

interface AlarmLogger {
  warn(message: string, metadata?: Record<string, unknown>): unknown;
}

export interface AlarmDeps {
  supabase: SupabaseClient;
  wakeup: WakeupClient;
  logger: AlarmLogger;
  clock: () => Date;
}

export function fireTime(firedAt: Date, now: Date): Date {
  return new Date(Math.max(now.getTime(), firedAt.getTime()));
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

export async function guardAlarm(
  deps: Pick<AlarmDeps, 'logger'>,
  message: string,
  target: Record<string, unknown>,
  work: () => Promise<AlarmSyncResult>,
): Promise<AlarmSyncResult> {
  try {
    return await work();
  } catch (error) {
    deps.logger.warn(message, { ...target, error: describe(error) });
    return 'failed';
  }
}

export async function withWakeupAlarms(
  target: Record<string, unknown>,
  run: (deps: AlarmDeps) => Promise<AlarmSyncResult>,
): Promise<AlarmSyncResult> {
  if (!isWakeupDispatch()) return 'interval';
  let deps: AlarmDeps;
  try {
    deps = { supabase: createSupabaseServiceClient(), wakeup: defaultWakeupClient(), logger, clock: () => new Date() };
  } catch (error) {
    logger.warn('[dispatch] alarm not set: wake-up dispatch is not configured', { ...target, error: describe(error) });
    return 'failed';
  }
  return run(deps);
}
