import { PROVIDER_DAILY_METRICS } from '@/lib/contracts/providers';
import type { SocialProvider } from '@/lib/providers/registry';
import { liveKey, liveTargets, runWithinBudget, type LiveLogger, type LivePost, type LiveTarget } from './live-counts';
import type { MetricsCounters, MetricsTarget } from './post-metrics';
import { classifySnapshotFailure, type MetricsNullReason } from './snapshot-failure';
import type { CounterBatch } from './youtube-counter-batch';

export const DAILY_SNAPSHOT_BUDGET_MS = 45_000;
const METRICS_SUMMARY_ABSENCE_MS = 36 * 60 * 60 * 1000;

export interface DailySnapshotRow {
  target: LiveTarget;
  counters: MetricsCounters;
}

export interface DailyAttempt {
  target: LiveTarget;
  reason: MetricsNullReason;
}

export interface DailySummary {
  provider: SocialProvider;
  expected: number;
  readCounters: number;
  viewsReported: number;
  viewsZero: number;
  failedByReason: Partial<Record<MetricsNullReason, number>>;
  unresolved: number;
  truncated: number;
  durationMs: number;
}

export interface DailySnapshotDeps {
  loadPosts: (userId: string) => Promise<LivePost[]>;
  counters: CounterBatch;
  resolveTarget: (userId: string, target: MetricsTarget) => Promise<MetricsTarget | null>;
  save: (
    userId: string,
    rows: readonly DailySnapshotRow[],
    attempts: readonly DailyAttempt[],
    summaries: readonly DailySummary[],
    fetchedAt: Date,
  ) => Promise<void>;
  lastSummaryAt: (userId: string) => Promise<Date | null>;
  track: (event: string, properties: Record<string, unknown>) => void;
  now: () => Date;
  logger: LiveLogger;
}

type Outcome =
  | { kind: 'read'; row: DailySnapshotRow }
  | { kind: 'failed'; attempt: DailyAttempt }
  | { kind: 'unresolved'; attempt: DailyAttempt };

function emptySummary(provider: SocialProvider): DailySummary {
  return {
    provider, expected: 0, readCounters: 0, viewsReported: 0, viewsZero: 0,
    failedByReason: {}, unresolved: 0, truncated: 0, durationMs: 0,
  };
}

function applyOutcome(summary: DailySummary, outcome: Outcome | undefined): void {
  if (outcome === undefined) {
    summary.truncated += 1;
    return;
  }
  if (outcome.kind === 'read') {
    summary.readCounters += 1;
    if (outcome.row.counters.views !== null) summary.viewsReported += 1;
    if (outcome.row.counters.views === 0) summary.viewsZero += 1;
    return;
  }
  if (outcome.kind === 'unresolved') {
    summary.unresolved += 1;
    return;
  }
  const seen = summary.failedByReason[outcome.attempt.reason];
  summary.failedByReason[outcome.attempt.reason] = seen === undefined ? 1 : seen + 1;
}

function summarize(
  targets: readonly LiveTarget[],
  outcomes: ReadonlyMap<string, Outcome>,
  durationMs: number,
): DailySummary[] {
  const byProvider = new Map<SocialProvider, DailySummary>();
  for (const target of targets) {
    let summary = byProvider.get(target.provider);
    if (summary === undefined) {
      summary = emptySummary(target.provider);
      byProvider.set(target.provider, summary);
    }
    summary.expected += 1;
    summary.durationMs = durationMs;
    applyOutcome(summary, outcomes.get(liveKey(target)));
  }
  return [...byProvider.values()];
}

async function warnIfSummaryAbsent(deps: DailySnapshotDeps, userId: string, startedAt: Date): Promise<void> {
  let last: Date | null;
  try {
    last = await deps.lastSummaryAt(userId);
  } catch (error) {
    deps.logger.warn('[metrics-daily] summary absence check failed; collection continues', {
      user_id: userId,
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }
  if (last === null) return;
  const gapMs = startedAt.getTime() - last.getTime();
  if (gapMs <= METRICS_SUMMARY_ABSENCE_MS) return;
  deps.logger.warn('[metrics-daily] no daily summary for over 36 hours', {
    user_id: userId,
    last_summary_at: last.toISOString(),
    gap_hours: Math.floor(gapMs / (60 * 60 * 1000)),
  });
}

export async function collectDailySnapshots(deps: DailySnapshotDeps, userId: string): Promise<number> {
  const startedAt = deps.now();
  const targets = liveTargets(await deps.loadPosts(userId));
  if (targets.length === 0) return 0;
  await warnIfSummaryAbsent(deps, userId, startedAt);
  const outcomes = new Map<string, Outcome>();
  const counterTargets: LiveTarget[] = [];
  for (const target of targets) {
    if (PROVIDER_DAILY_METRICS[target.provider] === 'no-counters') {
      outcomes.set(liveKey(target), { kind: 'failed', attempt: { target, reason: 'no_counters' } });
    } else {
      counterTargets.push(target);
    }
  }
  deps.counters.plan(counterTargets);
  await runWithinBudget(counterTargets, async (target) => {
    try {
      const resolved = await deps.resolveTarget(userId, target);
      if (resolved === null) {
        outcomes.set(liveKey(target), { kind: 'unresolved', attempt: { target, reason: 'unresolved_target' } });
        return;
      }
      const counters = await deps.counters.fetch(userId, resolved);
      outcomes.set(liveKey(target), {
        kind: 'read',
        row: { target: { ...target, accountId: resolved.accountId }, counters },
      });
    } catch (error) {
      outcomes.set(liveKey(target), {
        kind: 'failed',
        attempt: { target, reason: classifySnapshotFailure(error) },
      });
    }
  }, { now: deps.now, startedAt, budgetMs: DAILY_SNAPSHOT_BUDGET_MS });
  const settled = new Map(outcomes);
  const rows: DailySnapshotRow[] = [];
  const attempts: DailyAttempt[] = [];
  for (const outcome of settled.values()) {
    if (outcome.kind === 'read') rows.push(outcome.row);
    else attempts.push(outcome.attempt);
  }
  const durationMs = Math.max(0, deps.now().getTime() - startedAt.getTime());
  const summaries = summarize(targets, settled, durationMs);
  await deps.save(userId, rows, attempts, summaries, startedAt);
  for (const summary of summaries) {
    deps.track('metrics_daily_summary', {
      user_id: userId,
      provider: summary.provider,
      expected: summary.expected,
      read_counters: summary.readCounters,
      views_reported: summary.viewsReported,
      views_zero: summary.viewsZero,
      failed_by_reason: summary.failedByReason,
      unresolved: summary.unresolved,
      truncated: summary.truncated,
      duration_ms: summary.durationMs,
    });
  }
  const unread = summaries.reduce((sum, summary) => sum + summary.unresolved + summary.truncated
    + Object.entries(summary.failedByReason)
      .filter(([reason]) => reason !== 'no_counters')
      .reduce((failed, [, count]) => failed + count, 0), 0);
  if (unread > 0) {
    deps.logger.warn('[metrics-daily] some posts were not read today', {
      user_id: userId,
      expected: targets.length,
      read: rows.length,
      failures: Object.fromEntries(summaries.map((summary) => [summary.provider, summary.failedByReason])),
      unresolved: summaries.reduce((sum, summary) => sum + summary.unresolved, 0),
      truncated: summaries.reduce((sum, summary) => sum + summary.truncated, 0),
    });
  }
  return rows.length;
}
