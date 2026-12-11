import type { MetricsAlarmResult } from '@/lib/dispatch/metrics-dispatch';
import type { PostMetricsReport } from './post-metrics';

export const USER_METRICS_BUDGET_MS = 240_000;
export const USER_METRICS_MAX_POSTS = 500;

export interface MetricsAlarmState {
  version: number;
  confirmed: boolean;
}

export interface MetricsFireDeps {
  readAlarmState: (userId: string) => Promise<MetricsAlarmState | null>;
  collect: (userId: string) => Promise<PostMetricsReport>;
  rearm: (userId: string, fired: boolean) => Promise<MetricsAlarmResult | 'interval'>;
  flush: () => Promise<void>;
}

export interface MetricsFireAnswer {
  status: 200 | 503;
  outcome: 'missing' | 'stale' | 'rearmed' | 'collected' | 'rearm_failed';
  checked?: number;
  recorded?: number;
  truncated?: boolean;
}

export async function answerMetricsFire(
  deps: MetricsFireDeps,
  userId: string,
  version: number,
): Promise<MetricsFireAnswer> {
  const state = await deps.readAlarmState(userId);
  if (state === null) return { status: 200, outcome: 'missing' };
  if (version < state.version) {
    if (state.confirmed) return { status: 200, outcome: 'stale' };
    const repaired = await deps.rearm(userId, false);
    return repaired === 'failed'
      ? { status: 503, outcome: 'rearm_failed' }
      : { status: 200, outcome: 'rearmed' };
  }
  const report = await deps.collect(userId);
  await deps.flush();
  const next = await deps.rearm(userId, true);
  const counts = { checked: report.checked, recorded: report.recorded, truncated: report.truncated };
  if (next === 'failed') return { status: 503, outcome: 'rearm_failed', ...counts };
  return { status: 200, outcome: 'collected', ...counts };
}
