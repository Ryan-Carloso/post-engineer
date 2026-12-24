import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from './logger';
import { nativeAccountStates, summarizeNativeAccounts, type NativeAccountSummary } from './native/accounts';

const ACCOUNT_COLUMNS = 'provider_account_id, account_name';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function collectLabels(rows: unknown, labels: Map<string, string>): void {
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const { provider_account_id: accountId, account_name: name } = row;
    if (typeof accountId !== 'string' || accountId === '') continue;
    if (typeof name !== 'string' || name.trim() === '') continue;
    labels.set(accountId, name.trim());
  }
}

async function readAccountLabels(
  supabase: SupabaseClient,
  userId: string,
): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  try {
    const { data, error } = await supabase
      .from('social_accounts')
      .select(ACCOUNT_COLUMNS)
      .eq('user_id', userId);
    if (error !== null) {
      logger.warn('[post-detail] native account labels unavailable', {
        code: (error as { code?: string }).code,
      });
      return labels;
    }
    collectLabels(data, labels);
  } catch (error) {
    logger.warn('[post-detail] native account lookup failed', {
      reason: error instanceof Error ? error.name : 'Error',
    });
  }
  return labels;
}

export async function readNativeAccountsBatch(
  supabase: SupabaseClient,
  userId: string,
  outcomesList: readonly unknown[],
): Promise<NativeAccountSummary[][]> {
  const statesList = outcomesList.map((outcomes) => nativeAccountStates(outcomes));
  if (statesList.every((states) => states.length === 0)) return statesList.map(() => []);
  const labels = await readAccountLabels(supabase, userId);
  return statesList.map((states) => summarizeNativeAccounts(states, labels));
}

export async function readNativeAccounts(
  supabase: SupabaseClient,
  userId: string,
  outcomes: unknown,
): Promise<NativeAccountSummary[]> {
  const [accounts] = await readNativeAccountsBatch(supabase, userId, [outcomes]);
  if (accounts === undefined) throw new Error('Native accounts missing for post detail.');
  return accounts;
}
