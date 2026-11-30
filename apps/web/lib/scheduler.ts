import { isPoolTimeoutError } from './pool-timeout';

const POOL_BACKOFF_BASE_MS = 60_000;
const POOL_BACKOFF_CAP_MS = 300_000;
const POOL_BACKOFF_JITTER_MS = 30_000;

export interface SchedulerJob {
  name: string;
  dueAfterMs: number;
  leaseTtlSeconds: number;
  successEvent: string | null;
  routeLabel: string;
  run: () => Promise<unknown>;
}

interface SchedulerLogger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  error(message: string, error: unknown, context?: Record<string, unknown>): void;
}

export interface LeaseAcquisition {
  acquired: boolean;
  lastSuccessAt: Date | null;
}

export interface SchedulerDeps {
  jobs: SchedulerJob[];
  tickMs: number;
  getLastSuccess(job: string): Promise<Date | null>;
  acquireLease(job: string, ttlSeconds: number, holder: string): Promise<LeaseAcquisition>;
  recordSuccess(job: string): Promise<void>;
  releaseLease(job: string, holder: string): Promise<void>;
  track(event: string, properties?: Record<string, unknown>): void;
  logger: SchedulerLogger;
  holder: string;
  now: () => number;
}

export interface SchedulerHandle {
  start(): void;
  stop(): void;
}

export function createScheduler(deps: SchedulerDeps): SchedulerHandle {
  const timers: ReturnType<typeof setInterval>[] = [];
  const running = new Set<string>();
  const poolBackoff = new Map<string, { failures: number; nextAttemptAt: number }>();

  const releaseLease = async (job: SchedulerJob): Promise<void> => {
    try {
      await deps.releaseLease(job.name, deps.holder);
    } catch (error) {
      deps.logger.error(`[scheduler] ${job.name}: lease release failed`, error, {});
    }
  };

  const runJob = async (job: SchedulerJob): Promise<void> => {
    const backoff = poolBackoff.get(job.name);
    if (backoff !== undefined && deps.now() < backoff.nextAttemptAt) {
      deps.logger.debug(`[scheduler] ${job.name}: pool backoff, skipping tick`, {
        nextAttemptAt: new Date(backoff.nextAttemptAt).toISOString(),
      });
      return;
    }
    if (running.has(job.name)) {
      deps.logger.debug(`[scheduler] ${job.name}: previous run still going, skipping tick`, {});
      return;
    }
    running.add(job.name);
    let leased = false;
    try {
      const lastSuccessAt = await deps.getLastSuccess(job.name);
      const last = lastSuccessAt === null ? null : lastSuccessAt.getTime();
      if (last !== null && deps.now() - last < job.dueAfterMs) {
        deps.logger.debug(`[scheduler] ${job.name}: not due yet`, {
          lastSuccessAt: lastSuccessAt?.toISOString() ?? null,
          dueAfterMs: job.dueAfterMs,
        });
        return;
      }
      const { acquired } = await deps.acquireLease(job.name, job.leaseTtlSeconds, deps.holder);
      if (!acquired) {
        deps.logger.info(`[scheduler] ${job.name}: lease busy, skipping tick`, {
          holder: deps.holder,
        });
        return;
      }
      leased = true;
      await job.run();
      await deps.recordSuccess(job.name);
      if (job.successEvent !== null) deps.track(job.successEvent, { route: job.routeLabel, status: 200 });
      poolBackoff.delete(job.name);
    } catch (error) {
      deps.logger.error(`[scheduler] ${job.name}: run failed`, error, {});
      if (isPoolTimeoutError(error)) {
        const failures = (poolBackoff.get(job.name)?.failures ?? 0) + 1;
        const delay =
          Math.min(POOL_BACKOFF_BASE_MS * 2 ** (failures - 1), POOL_BACKOFF_CAP_MS) +
          Math.random() * POOL_BACKOFF_JITTER_MS;
        poolBackoff.set(job.name, { failures, nextAttemptAt: deps.now() + delay });
      } else {
        poolBackoff.delete(job.name);
      }
    } finally {
      if (leased) await releaseLease(job);
      running.delete(job.name);
    }
  };

  const tick = (): Promise<unknown[]> =>
    Promise.all(deps.jobs.map((job) => runJob(job)));

  return {
    start(): void {
      deps.track('scheduler_started', {
        jobs: deps.jobs.map((job) => ({
          name: job.name,
          dueAfterMs: job.dueAfterMs,
          leaseTtlSeconds: job.leaseTtlSeconds,
        })),
        holder: deps.holder,
        startedAt: new Date(deps.now()).toISOString(),
      });
      void tick();
      timers.push(setInterval(() => void tick(), deps.tickMs));
    },
    stop(): void {
      for (const timer of timers) clearInterval(timer);
      timers.length = 0;
    },
  };
}
