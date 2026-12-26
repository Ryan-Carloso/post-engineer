import { metricsWakeupKey } from '@/lib/dispatch/keys';
import type { WakeupClient } from '@/lib/dispatch/wakeup-client';

export interface MetricsAlarmPlan {
  at: Date | null;
  version: number;
}

export interface MetricsAlarmStore {
  planMetricsAlarm(userId: string, now: Date, fired: boolean): Promise<MetricsAlarmPlan | null>;
  confirmMetricsAlarm(userId: string, version: number, at: Date): Promise<void>;
}

interface MetricsAlarmLogger {
  warn(message: string, metadata?: Record<string, unknown>): unknown;
}

export interface MetricsAlarmDeps {
  store: MetricsAlarmStore;
  wakeup: WakeupClient;
  clock: () => Date;
  logger: MetricsAlarmLogger;
}

export type MetricsAlarmResult = 'scheduled' | 'cancelled' | 'missing' | 'failed';

export async function syncMetricsAlarmWith(
  deps: MetricsAlarmDeps,
  userId: string,
  options: { fired?: boolean } = {},
): Promise<MetricsAlarmResult> {
  const key = metricsWakeupKey(userId);
  try {
    const plan = await deps.store.planMetricsAlarm(userId, deps.clock(), options.fired === true);
    if (plan === null) return 'missing';
    if (plan.at === null) {
      await deps.wakeup.cancel(key, plan.version);
      await deps.store.confirmMetricsAlarm(userId, plan.version, deps.clock());
      return 'cancelled';
    }
    await deps.wakeup.set(key, plan.at, plan.version);
    await deps.store.confirmMetricsAlarm(userId, plan.version, deps.clock());
    return 'scheduled';
  } catch (error) {
    deps.logger.warn('[dispatch] metrics alarm not set; it is set again on the next publish or activity', {
      user_id: userId,
      error: error instanceof Error ? error.message : 'unknown error',
    });
    return 'failed';
  }
}
