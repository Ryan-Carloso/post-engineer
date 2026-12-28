import { DAILY_METRICS_COUNTER_PROVIDERS } from '@/lib/contracts/providers';
import { liveTargets, runWithinBudget, type LiveLogger, type LivePost, type LiveTarget } from './live-counts';
import type { MetricsCounters, MetricsTarget } from './post-metrics';
import { classifySnapshotFailure } from './snapshot-failure';
import type { CounterBatch } from './youtube-counter-batch';

export const DAILY_SNAPSHOT_BUDGET_MS = 45_000;

interface DailySnapshotRow {
  target: LiveTarget;
  counters: MetricsCounters;
}

export interface DailySnapshotDeps {
  loadPosts: (userId: string) => Promise<LivePost[]>;
  counters: CounterBatch;
  resolveTarget: (userId: string, target: MetricsTarget) => Promise<MetricsTarget | null>;
  save: (userId: string, rows: readonly DailySnapshotRow[], fetchedAt: Date) => Promise<void>;
  now: () => Date;
  logger: LiveLogger;
}

export async function collectDailySnapshots(deps: DailySnapshotDeps, userId: string): Promise<number> {
  const startedAt = deps.now();
  const targets = liveTargets(await deps.loadPosts(userId))
    .filter((target) => DAILY_METRICS_COUNTER_PROVIDERS.includes(target.provider));
  if (targets.length === 0) return 0;
  deps.counters.plan(targets);
  const rows: DailySnapshotRow[] = [];
  const failures = new Map<string, number>();
  await runWithinBudget(targets, async (target) => {
    try {
      const resolved = await deps.resolveTarget(userId, target);
      if (resolved === null) return;
      rows.push({
        target: { ...target, accountId: resolved.accountId },
        counters: await deps.counters.fetch(userId, resolved),
      });
    } catch (error) {
      const key = `${target.provider}:${classifySnapshotFailure(error)}`;
      const seen = failures.get(key);
      failures.set(key, seen === undefined ? 1 : seen + 1);
    }
  }, { now: deps.now, startedAt, budgetMs: DAILY_SNAPSHOT_BUDGET_MS });
  const read = [...rows];
  if (read.length > 0) await deps.save(userId, read, startedAt);
  if (read.length < targets.length) {
    deps.logger.warn('[metrics-daily] some posts were not read today', {
      user_id: userId,
      expected: targets.length,
      read: read.length,
      failures: Object.fromEntries(failures),
    });
  }
  return read.length;
}
