import type { MediaWakeupKind } from '@/lib/dispatch/keys';

export const ACTIVITY_HOOK_MIN_INTERVAL_MS = 60 * 60 * 1000;
export const ACTIVITY_HOOK_BUDGET_MS = 45_000;
export const ACTIVITY_OVERDUE_GRACE_MS = 2 * 60 * 1000;
export const ACTIVITY_MAX_SLOTS = 50;
export const ACTIVITY_MAX_ACCOUNTS = 20;
export const ACTIVITY_MAX_MEDIA = 20;

export interface TokenAccountExpiry {
  id: string;
  expiresAt: string;
}

export interface OverdueMedia {
  kind: MediaWakeupKind;
  id: string;
}

export interface ActivityHookStore {
  claim(userId: string, now: Date): Promise<boolean>;
  rearmSlots(userId: string, now: Date): Promise<string[]>;
  tokenAccounts(userId: string, now: Date): Promise<TokenAccountExpiry[]>;
  metricsAlarmStale(userId: string, now: Date): Promise<boolean>;
  overdueMedia(userId: string, now: Date): Promise<OverdueMedia[]>;
}

interface ActivityLogger {
  warn(message: string, metadata?: Record<string, unknown>): unknown;
}

export interface ActivityHookDeps {
  store: ActivityHookStore;
  syncSlots(slotIds: readonly string[]): Promise<readonly string[]>;
  syncToken(accountId: string, expiresAt: string): Promise<string>;
  syncMedia(item: OverdueMedia, at: Date): Promise<string>;
  syncMetrics(userId: string): Promise<string>;
  clock: () => Date;
  logger: ActivityLogger;
  budgetMs?: number;
}

export interface ActivityHookReport {
  claimed: boolean;
  slots: number;
  tokens: number;
  media: number;
  metrics: boolean;
  budgetSpent: boolean;
}

const SET_RESULTS = new Set(['scheduled', 'cancelled']);

function countSet(results: readonly string[]): number {
  return results.filter((result) => SET_RESULTS.has(result)).length;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

type Step = (deps: ActivityHookDeps, userId: string, now: Date, report: ActivityHookReport) => Promise<void>;

const rearmSlots: Step = async (deps, userId, now, report) => {
  const slotIds = await deps.store.rearmSlots(userId, now);
  if (slotIds.length > 0) report.slots = countSet(await deps.syncSlots(slotIds));
};

const rearmTokens: Step = async (deps, userId, now, report) => {
  const accounts = await deps.store.tokenAccounts(userId, now);
  report.tokens = countSet(await Promise.all(accounts.map((account) => deps.syncToken(account.id, account.expiresAt))));
};

const rearmMetrics: Step = async (deps, userId, now, report) => {
  if (!(await deps.store.metricsAlarmStale(userId, now))) return;
  report.metrics = SET_RESULTS.has(await deps.syncMetrics(userId));
};

const rearmMedia: Step = async (deps, userId, now, report) => {
  const items = await deps.store.overdueMedia(userId, now);
  report.media = countSet(await Promise.all(items.map((item) => deps.syncMedia(item, now))));
};

const STEPS: readonly Step[] = [rearmSlots, rearmTokens, rearmMetrics, rearmMedia];

async function repair(
  deps: ActivityHookDeps,
  userId: string,
  now: Date,
  deadline: number,
  report: ActivityHookReport,
): Promise<boolean> {
  for (const step of STEPS) {
    if (deps.clock().getTime() >= deadline) return false;
    await step(deps, userId, now, report);
  }
  return true;
}

async function withinBudget(work: Promise<boolean>, budgetMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), budgetMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const FAILED_MESSAGE = '[activity] activity hook failed; it runs again on a later activity';

export async function runActivityHookWith(deps: ActivityHookDeps, userId: string): Promise<ActivityHookReport> {
  const report: ActivityHookReport = { claimed: false, slots: 0, tokens: 0, media: 0, metrics: false, budgetSpent: false };
  let now: Date;
  try {
    now = deps.clock();
    report.claimed = await deps.store.claim(userId, now);
  } catch (error) {
    deps.logger.warn(FAILED_MESSAGE, { userId, error: describe(error) });
    return report;
  }
  if (!report.claimed) return report;
  const budgetMs = deps.budgetMs ?? ACTIVITY_HOOK_BUDGET_MS;
  const work = repair(deps, userId, now, now.getTime() + budgetMs, report).catch((error: unknown) => {
    deps.logger.warn(FAILED_MESSAGE, { userId, error: describe(error) });
    return true;
  });
  if (!(await withinBudget(work, budgetMs))) {
    report.budgetSpent = true;
    deps.logger.warn('[activity] budget spent; the rest is repaired on a later activity', { userId });
  }
  return report;
}
