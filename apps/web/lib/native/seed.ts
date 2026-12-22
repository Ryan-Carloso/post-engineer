import type { ScheduleMode } from '@/lib/contracts/schedule';
import { planNative } from '@/lib/native/plan';
import { isNativeNetwork } from '@/lib/native/types';
import type { AccountOutcome } from '@/lib/publisher/types';

const READY_SLOT_STATUS = 'ready';
const SEEDED_STATUS = 'scheduled_pending';

export interface SeedAccount {
  provider: string;
  accountId: string;
}

export interface SeedableSlot {
  status: string | null;
  slotAt: string;
  mediaKind: string | null;
  mediaStored: boolean;
  outcomes: readonly unknown[];
  privacy?: string | null;
  scheduleMode?: ScheduleMode | null;
}

export interface SeedOutcomesInput {
  slot: SeedableSlot;
  accounts: readonly SeedAccount[];
  now: Date;
}

export interface SeedOutcomesResult {
  placeholders: AccountOutcome[];
  seeded: string[];
}

export type SeedSlotResult = 'seeded' | 'unchanged' | 'skipped' | 'missing' | 'failed';

export interface SeedableTarget {
  slot: SeedableSlot;
  accounts: SeedAccount[];
}

export interface NativeSeedStore {
  readTarget(slotId: string): Promise<SeedableTarget | null>;
  appendOutcomes(slotId: string, appended: readonly AccountOutcome[]): Promise<void>;
}

export interface NativeSeedDeps {
  store: NativeSeedStore;
  clock: () => Date;
}

export interface OutcomeRow {
  provider: string;
  accountId: string;
  video: string;
  status: string;
  native?: unknown;
  nextEventAt?: string;
}

function rowOf(value: unknown): OutcomeRow | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const { provider, accountId, video, status, native } = record;
  if (typeof provider !== 'string' || typeof accountId !== 'string') return null;
  if (typeof video !== 'string' || typeof status !== 'string') return null;
  if (typeof native !== 'object' || native === null) return { provider, accountId, video, status };
  return { provider, accountId, video, status, native };
}

function rowsOf(outcomes: readonly unknown[]): OutcomeRow[] {
  const rows: OutcomeRow[] = [];
  for (const outcome of outcomes) {
    const row = rowOf(outcome);
    if (row !== null) rows.push(row);
  }
  return rows;
}

function placeholderOf(account: SeedAccount, nextEventAt: string | null): AccountOutcome {
  const outcome: AccountOutcome = {
    provider: account.provider,
    accountId: account.accountId,
    video: '',
    status: SEEDED_STATUS,
    attempts: 0,
    code: null,
    requiresUser: false,
    notice: null,
    error: null,
    retryAt: null,
  };
  if (nextEventAt !== null) outcome.nextEventAt = nextEventAt;
  return outcome;
}

export function isSeededOutcome(outcome: OutcomeRow): boolean {
  return outcome.video === '' && outcome.status === SEEDED_STATUS && outcome.native === undefined;
}

function alreadySeeded(rows: readonly OutcomeRow[], account: SeedAccount): boolean {
  return rows.some((row) => row.provider === account.provider && row.accountId === account.accountId);
}

function plansNative(slot: SeedableSlot, account: SeedAccount, now: Date): boolean {
  if (!isNativeNetwork(account.provider)) return false;
  const slotAt = new Date(slot.slotAt);
  if (Number.isNaN(slotAt.getTime())) return false;
  return planNative({ provider: account.provider, mediaKind: slot.mediaKind, slotAt, now, privacy: slot.privacy ?? null, scheduleMode: slot.scheduleMode ?? null }) === 'native';
}

function placeholderFor(
  input: SeedOutcomesInput,
  account: SeedAccount,
  rows: readonly OutcomeRow[],
): AccountOutcome | null {
  if (alreadySeeded(rows, account)) return null;
  if (plansNative(input.slot, account, input.now)) return placeholderOf(account, input.now.toISOString());
  return placeholderOf(account, null);
}

export function seedSlotOutcomes(input: SeedOutcomesInput): SeedOutcomesResult {
  const placeholders: AccountOutcome[] = [];
  const seeded: string[] = [];
  if (input.slot.status !== READY_SLOT_STATUS || !input.slot.mediaStored) return { placeholders, seeded };
  const rows = rowsOf(input.slot.outcomes);
  for (const account of input.accounts) {
    const placeholder = placeholderFor(input, account, rows);
    if (placeholder === null) continue;
    placeholders.push(placeholder);
    seeded.push(`${account.provider}:${account.accountId}`);
  }
  return { placeholders, seeded };
}

export function settleSeededOutcomes(
  outcomes: OutcomeRow[],
  provider: string,
  started: ReadonlySet<string>,
): boolean {
  let settled = false;
  for (let index = outcomes.length - 1; index >= 0; index -= 1) {
    const outcome = outcomes[index];
    if (outcome === undefined || outcome.provider !== provider || !isSeededOutcome(outcome)) continue;
    if (started.has(outcome.accountId)) {
      outcomes.splice(index, 1);
      settled = true;
      continue;
    }
    if (outcome.nextEventAt === undefined) continue;
    delete outcome.nextEventAt;
    settled = true;
  }
  return settled;
}

export async function seedNativeSlotWith(deps: NativeSeedDeps, slotId: string): Promise<SeedSlotResult> {
  const target = await deps.store.readTarget(slotId);
  if (target === null) return 'missing';
  const { placeholders, seeded } = seedSlotOutcomes({
    slot: target.slot,
    accounts: target.accounts,
    now: deps.clock(),
  });
  if (seeded.length === 0) return 'unchanged';
  await deps.store.appendOutcomes(slotId, placeholders);
  return 'seeded';
}
