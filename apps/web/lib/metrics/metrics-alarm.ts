import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { isWakeupDispatch } from '@/lib/dispatch/config';
import { defaultWakeupClient } from '@/lib/dispatch/dispatch';
import {
  syncMetricsAlarmWith,
  type MetricsAlarmDeps,
  type MetricsAlarmPlan,
  type MetricsAlarmResult,
  type MetricsAlarmStore,
} from '@/lib/dispatch/metrics-dispatch';
import { logger } from '@/lib/logger';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

export function parseMetricsAlarmPlan(data: unknown): MetricsAlarmPlan | null {
  if (typeof data !== 'object' || data === null) throw new Error('plan_metrics_alarm returned no plan');
  const record = data as Record<string, unknown>;
  if (record.outcome === 'missing') return null;
  const version = Number(record.version);
  if (record.outcome !== 'planned' || !Number.isSafeInteger(version)) {
    throw new Error('plan_metrics_alarm returned an unknown plan');
  }
  if (record.at === null || record.at === undefined) return { at: null, version };
  const at = typeof record.at === 'string' ? new Date(record.at) : new Date(Number.NaN);
  if (Number.isNaN(at.getTime())) throw new Error('plan_metrics_alarm returned an invalid time');
  return { at, version };
}

export function createMetricsAlarmStore(supabase: SupabaseClient): MetricsAlarmStore {
  return {
    async planMetricsAlarm(userId, now, fired) {
      const { data, error } = await supabase.rpc('plan_metrics_alarm', {
        p_user_id: userId,
        p_now: now.toISOString(),
        p_fired: fired,
      });
      if (error) throw new Error(`plan_metrics_alarm failed: ${error.message}`);
      return parseMetricsAlarmPlan(data);
    },
    async confirmMetricsAlarm(userId, version, at) {
      const { error } = await supabase
        .from('user_profiles')
        .update({ metrics_alarm_set_at: at.toISOString() })
        .eq('id', userId)
        .eq('metrics_alarm_version', version);
      if (error) throw new Error(`metrics alarm confirm failed: ${error.message}`);
    },
  };
}

function defaultDeps(): MetricsAlarmDeps {
  return {
    store: createMetricsAlarmStore(createSupabaseServiceClient()),
    wakeup: defaultWakeupClient(),
    clock: () => new Date(),
    logger,
  };
}

export async function syncMetricsAlarm(
  userId: string,
  options: { fired?: boolean } = {},
): Promise<MetricsAlarmResult | 'interval'> {
  if (!isWakeupDispatch()) return 'interval';
  let deps: MetricsAlarmDeps;
  try {
    deps = defaultDeps();
  } catch (error) {
    logger.warn('[dispatch] metrics alarm not set; wake-up is not configured', {
      user_id: userId,
      error: error instanceof Error ? error.message : 'unknown error',
    });
    return 'failed';
  }
  return syncMetricsAlarmWith(deps, userId, options);
}
