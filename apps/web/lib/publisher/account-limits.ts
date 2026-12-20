import type { SupabaseClient } from '@supabase/supabase-js';

export interface ProviderAccountLimit {
  titleMaxChars?: number;
  bodyMaxChars?: number;
}

export type AccountLimitMap = Record<string, Record<string, ProviderAccountLimit>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positiveInteger(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) return undefined;
  return value;
}

function readLimit(limits: Record<string, unknown>, camel: string, snake: string): number | undefined {
  return positiveInteger(limits[camel]) ?? positiveInteger(limits[snake]);
}

export function parseAccountLimitMetadata(metadata: unknown): ProviderAccountLimit | null {
  if (!isRecord(metadata) || !isRecord(metadata.limits)) return null;
  const limits = metadata.limits;
  const titleMaxChars = readLimit(limits, 'titleMaxChars', 'title_max_chars');
  const bodyMaxChars = readLimit(limits, 'bodyMaxChars', 'body_max_chars');
  if (titleMaxChars === undefined && bodyMaxChars === undefined) return null;
  return {
    ...(titleMaxChars === undefined ? {} : { titleMaxChars }),
    ...(bodyMaxChars === undefined ? {} : { bodyMaxChars }),
  };
}

export async function loadAccountLimits(
  supabase: SupabaseClient,
  userId: string,
  providers: readonly string[],
  accountIds: Record<string, readonly string[] | undefined>,
): Promise<AccountLimitMap> {
  if (!providers.includes('ghost')) return {};
  const wanted = new Set((accountIds.ghost ?? []).filter((id) => id.trim() !== ''));
  if (wanted.size === 0) return {};
  const { data, error } = await supabase
    .from('social_accounts')
    .select('provider_account_id, account_metadata')
    .eq('user_id', userId)
    .eq('provider', 'ghost');
  if (error) throw new Error(`Failed to load account limits: ${error.message}`);
  const ghostLimits: Record<string, ProviderAccountLimit> = {};
  for (const row of data ?? []) {
    if (!isRecord(row)) continue;
    const accountId = typeof row.provider_account_id === 'string' ? row.provider_account_id : '';
    if (!wanted.has(accountId)) continue;
    const parsed = parseAccountLimitMetadata(row.account_metadata);
    if (parsed !== null) ghostLimits[accountId] = parsed;
  }
  return Object.keys(ghostLimits).length === 0 ? {} : { ghost: ghostLimits };
}
