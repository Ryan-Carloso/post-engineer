import type { MetricsAlarmResult } from '@/lib/dispatch/metrics-dispatch';
import type { PostMetricsReport } from './post-metrics';

export const USER_METRICS_BUDGET_MS = 240_000;
export const USER_METRICS_MAX_POSTS = 500;

export type MetricsClaim =
  | { outcome: 'claimed' }
  | { outcome: 'missing' }
  | { outcome: 'stale'; confirmed: boolean };

export interface MetricsFireLogger {
  warn(message: string, metadata?: Record<string, unknown>): unknown;
  error(message: string, error: unknown, metadata?: Record<string, unknown>): unknown;
}

export interface MetricsFireDeps {
  claim: (userId: string, version: number) => Promise<MetricsClaim>;
  collect: (userId: string) => Promise<PostMetricsReport>;
  rearm: (userId: string, fired: boolean) => Promise<MetricsAlarmResult | 'interval'>;
  flush: () => Promise<void>;
  logger: MetricsFireLogger;
}

export type MetricsFireAnswer =
  | { status: 202; outcome: 'claimed'; work: () => Promise<void> }
  | { status: 200; outcome: 'missing' | 'stale' | 'rearmed' }
  | { status: 503; outcome: 'rearm_failed' };

async function collectAndRearm(deps: MetricsFireDeps, userId: string): Promise<void> {
  try {
    const report = await deps.collect(userId);
    await deps.flush();
    const next = await deps.rearm(userId, true);
    if (next === 'failed') {
      deps.logger.warn('[collect-metrics] next metrics alarm not set; the activity hook sets it again', {
        userId,
        checked: report.checked,
      });
    }
  } catch (error) {
    deps.logger.error('[collect-metrics] metrics collection failed after the fire was claimed', error, { userId });
  }
}

export async function answerMetricsFire(
  deps: MetricsFireDeps,
  userId: string,
  version: number,
): Promise<MetricsFireAnswer> {
  const claim = await deps.claim(userId, version);
  if (claim.outcome === 'missing') return { status: 200, outcome: 'missing' };
  if (claim.outcome === 'stale') {
    if (claim.confirmed) return { status: 200, outcome: 'stale' };
    const repaired = await deps.rearm(userId, false);
    return repaired === 'failed' ? { status: 503, outcome: 'rearm_failed' } : { status: 200, outcome: 'rearmed' };
  }
  return { status: 202, outcome: 'claimed', work: () => collectAndRearm(deps, userId) };
}
