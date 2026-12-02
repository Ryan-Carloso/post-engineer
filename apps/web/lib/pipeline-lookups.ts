import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';

export async function loadNames(supabase: SupabaseClient, userId: string, ids: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  const { data, error } = await supabase.from('personas').select('id, name').eq('user_id', userId).in('id', ids);
  if (error) {
    logger.error('[pipeline] persona names failed', error);
    return map;
  }
  for (const row of data ?? []) {
    if (typeof row.id === 'string' && typeof row.name === 'string') map.set(row.id, row.name);
  }
  return map;
}

export async function loadKeyNames(supabase: SupabaseClient, userId: string, ids: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  const { data, error } = await supabase.from('user_api_keys').select('id, name').eq('user_id', userId).in('id', ids);
  if (error) {
    logger.error('[pipeline] key names failed', error);
    return map;
  }
  for (const row of data ?? []) {
    if (typeof row.id === 'string' && typeof row.name === 'string') map.set(row.id, row.name);
  }
  return map;
}
