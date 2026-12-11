import { canDeleteRemote, isNativeNetwork, isNativeStatus, parseNativeState, type NativeState } from './types';

export interface NativeAccountState {
  provider: NativeState['network'];
  accountId: string;
  status: NativeState['status'];
  publishAt: string;
  remoteUrl: string | null;
  outOfSyncReason: string | null;
  canResync: boolean;
}

export interface NativeAccountSummary extends NativeAccountState {
  accountLabel: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function httpsUrl(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('https://') ? value : null;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function canResyncOf(provider: NativeState['network'], status: NativeState['status']): boolean {
  return status === 'out_of_sync' && canDeleteRemote(provider);
}

function stateOf(native: NativeState, accountId: string): NativeAccountState {
  return {
    provider: native.network,
    accountId,
    status: native.status,
    publishAt: native.publishAt,
    remoteUrl: native.remoteUrl ?? null,
    outOfSyncReason: native.outOfSyncReason ?? null,
    canResync: canResyncOf(native.network, native.status),
  };
}

export function nativeAccountStates(outcomes: unknown): NativeAccountState[] {
  if (!Array.isArray(outcomes)) return [];
  const byAccount = new Map<string, NativeAccountState>();
  for (const outcome of outcomes) {
    if (!isRecord(outcome)) continue;
    const accountId = nonEmptyString(outcome.accountId);
    if (accountId === null) continue;
    const native = parseNativeState(outcome.native);
    if (native === null) continue;
    byAccount.set(`${native.network}:${accountId}`, stateOf(native, accountId));
  }
  return [...byAccount.values()];
}

function labelOf(accountId: string, labels: ReadonlyMap<string, string>): string {
  const label = labels.get(accountId);
  return label === undefined ? accountId : label;
}

export function summarizeNativeAccounts(
  states: readonly NativeAccountState[],
  labels: ReadonlyMap<string, string>,
): NativeAccountSummary[] {
  return states.map((state) => ({ ...state, accountLabel: labelOf(state.accountId, labels) }));
}

function narrowNativeAccount(entry: unknown): NativeAccountSummary | null {
  if (!isRecord(entry)) return null;
  const { provider, accountId, status, publishAt } = entry;
  if (!isNativeNetwork(provider) || !isNativeStatus(status)) return null;
  const id = nonEmptyString(accountId);
  if (id === null || !isIsoDate(publishAt)) return null;
  return {
    provider,
    accountId: id,
    accountLabel: nonEmptyString(entry.accountLabel) ?? id,
    status,
    publishAt,
    remoteUrl: httpsUrl(entry.remoteUrl),
    outOfSyncReason: nonEmptyString(entry.outOfSyncReason),
    canResync: entry.canResync === true && canResyncOf(provider, status),
  };
}

export function narrowNativeAccounts(value: unknown): NativeAccountSummary[] {
  if (!Array.isArray(value)) return [];
  const accounts: NativeAccountSummary[] = [];
  for (const entry of value) {
    const account = narrowNativeAccount(entry);
    if (account !== null) accounts.push(account);
  }
  return accounts;
}
