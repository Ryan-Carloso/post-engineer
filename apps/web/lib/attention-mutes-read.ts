import type { SupabaseClient } from '@supabase/supabase-js';
import { isMutableAttentionCode, type AttentionMute } from '@/lib/attention-mutes';
import { logger } from '@/lib/logger';

export async function readAttentionMutes(supabase: SupabaseClient, userId: string): Promise<AttentionMute[]> {
  const { data, error } = await supabase
    .from('attention_mutes')
    .select('provider, account_id, code')
    .eq('user_id', userId);
  if (error) {
    logger.error('[attention-mutes] lookup failed', error, { user_id: userId });
    return [];
  }
  if (data === null || data.length === 0) return [];
  const { data: accounts, error: accountsError } = await supabase
    .from('social_accounts')
    .select('provider, provider_account_id, account_name')
    .eq('user_id', userId)
    .in('provider_account_id', data.map((row) => row.account_id));
  if (accountsError) logger.warn('[attention-mutes] account names lookup failed', { user_id: userId });
  const names = new Map<string, unknown>();
  if (accounts !== null) {
    for (const account of accounts) names.set(`${account.provider}:${account.provider_account_id}`, account.account_name);
  }
  return data.flatMap((row): AttentionMute[] => {
    if (!isMutableAttentionCode(row.code)) return [];
    const name = names.get(`${row.provider}:${row.account_id}`);
    return [{
      provider: row.provider,
      accountId: row.account_id,
      code: row.code,
      accountName: typeof name === 'string' && name.trim() !== '' ? name.trim() : null,
    }];
  });
}
