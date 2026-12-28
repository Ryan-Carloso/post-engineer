import type { MetricsAlarmResult } from '@/lib/dispatch/metrics-dispatch';
import type { CaptionRunReport } from '@/lib/post-captions/caption-run';
import type { ExperimentRunReport } from '@/lib/experiments/ab-run';
import type { PostMetricsReport } from './post-metrics';

export const USER_METRICS_BUDGET_MS = 240_000;
export const USER_METRICS_MAX_POSTS = 500;
export const USER_CAPTIONS_BUDGET_MS = 120_000;
export const USER_FIRE_DEADLINE_MS = 270_000;

export type MetricsClaim =
  | { outcome: 'claimed' }
  | { outcome: 'missing' }
  | { outcome: 'stale'; confirmed: boolean };

interface MetricsFireLogger {
  warn(message: string, metadata?: Record<string, unknown>): unknown;
  error(message: string, error: unknown, metadata?: Record<string, unknown>): unknown;
}

export interface MetricsFireDeps {
  claim: (userId: string, version: number) => Promise<MetricsClaim>;
  purgeCaptionText: (now: Date) => Promise<number>;
  snapshotDay: (userId: string) => Promise<number>;
  collect: (userId: string) => Promise<PostMetricsReport>;
  collectCaptions: (userId: string, deadline: Date) => Promise<CaptionRunReport>;
  evaluateExperiments: (userId: string, deadline: Date) => Promise<ExperimentRunReport>;
  rearm: (userId: string, fired: boolean) => Promise<MetricsAlarmResult | 'interval'>;
  flush: () => Promise<void>;
  logger: MetricsFireLogger;
  now: () => Date;
}

export type MetricsFireAnswer =
  | { status: 202; outcome: 'claimed'; work: () => Promise<void> }
  | { status: 200; outcome: 'missing' | 'stale' | 'rearmed' }
  | { status: 503; outcome: 'rearm_failed' };

async function purgeCaptionText(deps: MetricsFireDeps, userId: string): Promise<void> {
  try {
    await deps.purgeCaptionText(deps.now());
  } catch (error) {
    deps.logger.error('[collect-metrics] expired caption text not purged; the next fire of any user retries', error, { user_id: userId });
  }
}

async function snapshotDay(deps: MetricsFireDeps, userId: string): Promise<void> {
  try {
    await deps.snapshotDay(userId);
  } catch (error) {
    deps.logger.error('[collect-metrics] daily views not stored; this day has no reading unless the app is opened', error, { user_id: userId });
  }
}

async function collectMetrics(deps: MetricsFireDeps, userId: string): Promise<void> {
  try {
    await deps.collect(userId);
    await deps.flush();
  } catch (error) {
    deps.logger.error('[collect-metrics] metrics collection failed after the fire was claimed', error, { user_id: userId });
  }
}

async function collectCaptions(deps: MetricsFireDeps, userId: string, deadline: Date): Promise<void> {
  try {
    const report = await deps.collectCaptions(userId, deadline);
    if (report.errors > 0) {
      deps.logger.warn('[collect-metrics] some captions were not collected; they are retried later', { user_id: userId, ...report });
    }
  } catch (error) {
    deps.logger.error('[collect-metrics] caption collection failed; metrics were not affected', error, { user_id: userId });
  }
}

async function evaluateExperiments(deps: MetricsFireDeps, userId: string, deadline: Date): Promise<void> {
  try {
    const report = await deps.evaluateExperiments(userId, deadline);
    if (report.errors > 0 || report.deferred > 0) {
      deps.logger.warn('[collect-metrics] some tests were not evaluated; the next fire retries', { user_id: userId, ...report });
    }
  } catch (error) {
    deps.logger.error('[collect-metrics] test evaluation failed; metrics were not affected', error, { user_id: userId });
  }
}

async function rearmAfterFire(deps: MetricsFireDeps, userId: string): Promise<void> {
  try {
    const next = await deps.rearm(userId, true);
    if (next === 'failed') {
      deps.logger.warn('[collect-metrics] next metrics alarm not set; the activity hook sets it again', { user_id: userId });
    }
  } catch (error) {
    deps.logger.error('[collect-metrics] next metrics alarm not set after the fire', error, { user_id: userId });
  }
}

function captionDeadline(deps: MetricsFireDeps, startedAt: Date): Date {
  return new Date(Math.min(deps.now().getTime() + USER_CAPTIONS_BUDGET_MS, startedAt.getTime() + USER_FIRE_DEADLINE_MS));
}

async function collectAndRearm(deps: MetricsFireDeps, userId: string): Promise<void> {
  const startedAt = deps.now();
  await snapshotDay(deps, userId);
  await purgeCaptionText(deps, userId);
  await collectMetrics(deps, userId);
  await collectCaptions(deps, userId, captionDeadline(deps, startedAt));
  try {
    await evaluateExperiments(deps, userId, new Date(startedAt.getTime() + USER_FIRE_DEADLINE_MS));
  } finally {
    await rearmAfterFire(deps, userId);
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
