import { hasRefreshableToken } from '@/lib/dispatch/token-alarm';

export const ACTIVITY_HOOK_MIN_INTERVAL_MS = 60 * 60 * 1000;
export const ACTIVITY_HOOK_BUDGET_MS = 45_000;
export const ACTIVITY_OVERDUE_GRACE_MS = 2 * 60 * 1000;
export const ACTIVITY_MAX_SLOTS = 50;
export const ACTIVITY_MAX_ACCOUNTS = 20;

export interface TokenAccountExpiry {
  id: string;
  expiresAt: string;
  provider: string;
}

export interface ActivityHookStore {
  claim(userId: string, now: Date): Promise<boolean>;
  nativeSeedSlots(userId: string, now: Date): Promise<string[]>;
  rearmSlots(userId: string, now: Date): Promise<string[]>;
  tokenAccounts(userId: string, now: Date): Promise<TokenAccountExpiry[]>;
  metricsAlarmStale(userId: string, now: Date): Promise<boolean>;
}

interface ActivityLogger {
  warn(message: string, metadata?: Record<string, unknown>): unknown;
}

export interface ActivityHookDeps {
  store: ActivityHookStore;
  seedNative(slotIds: readonly string[]): Promise<readonly string[]>;
  syncSlots(slotIds: readonly string[]): Promise<readonly string[]>;
  syncToken(accountId: string, expiresAt: string, provider: string): Promise<string>;
  syncMetrics(userId: string): Promise<string>;
  clock: () => Date;
  logger: ActivityLogger;
  budgetMs?: number;
  track?: (event: string, properties: Record<string, unknown>) => void;
}

export interface ActivityHookReport {
  claimed: boolean;
  native: number;
  slots: number;
  tokens: number;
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

const SEED_RESULTS = new Set(['seeded']);

const seedNative: Step = async (deps, userId, now, report) => {
  const slotIds = await deps.store.nativeSeedSlots(userId, now);
  if (slotIds.length > 0) report.native = (await deps.seedNative(slotIds)).filter((result) => SEED_RESULTS.has(result)).length;
};

const rearmSlots: Step = async (deps, userId, now, report) => {
  const slotIds = await deps.store.rearmSlots(userId, now);
  if (slotIds.length === 0) return;
  deps.track?.('dispatch_alarm_missing', { user_id: userId, slot_count: slotIds.length });
  report.slots = countSet(await deps.syncSlots(slotIds));
};

const rearmTokens: Step = async (deps, userId, now, report) => {
  const accounts = await deps.store.tokenAccounts(userId, now);
  report.tokens = countSet(await Promise.all(accounts.map((account) =>
    hasRefreshableToken(account.provider)
      ? deps.syncToken(account.id, account.expiresAt, account.provider)
      : Promise.resolve('none'),
  )));
};

const rearmMetrics: Step = async (deps, userId, now, report) => {
  if (!(await deps.store.metricsAlarmStale(userId, now))) return;
  report.metrics = SET_RESULTS.has(await deps.syncMetrics(userId));
};

const STEPS: ReadonlyArray<readonly [string, Step]> = [
  ['native', seedNative],
  ['slots', rearmSlots],
  ['tokens', rearmTokens],
  ['metrics', rearmMetrics],
];

async function repair(
  deps: ActivityHookDeps,
  userId: string,
  now: Date,
  deadline: number,
  state: { report: ActivityHookReport; failures: string[] },
): Promise<boolean> {
  for (const [name, step] of STEPS) {
    if (deps.clock().getTime() >= deadline) return false;
    try {
      await step(deps, userId, now, state.report);
    } catch (error) {
      state.failures.push(`${name}: ${describe(error)}`);
    }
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
const BUDGET_MESSAGE = '[activity] budget spent; the rest is repaired on a later activity';

export async function runActivityHookWith(deps: ActivityHookDeps, userId: string): Promise<ActivityHookReport> {
  const report: ActivityHookReport = { claimed: false, native: 0, slots: 0, tokens: 0, metrics: false, budgetSpent: false };
  let now: Date;
  try {
    now = deps.clock();
    report.claimed = await deps.store.claim(userId, now);
  } catch (error) {
    deps.logger.warn(FAILED_MESSAGE, { user_id: userId, error: describe(error) });
    return report;
  }
  if (!report.claimed) return report;
  const budgetMs = deps.budgetMs ?? ACTIVITY_HOOK_BUDGET_MS;
  const state = { report, failures: [] as string[] };
  const finished = await withinBudget(repair(deps, userId, now, now.getTime() + budgetMs, state), budgetMs);
  const failures = [...state.failures];
  if (!finished) {
    report.budgetSpent = true;
    deps.logger.warn(BUDGET_MESSAGE, { user_id: userId, failures });
  } else if (failures.length > 0) {
    deps.logger.warn(FAILED_MESSAGE, { user_id: userId, error: failures.join('; ') });
  }
  return { ...report };
}
