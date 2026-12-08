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

export async function loadPersonaName(supabase: SupabaseClient, userId: string, personaId: string | null): Promise<string | null> {
  if (personaId === null) return null;
  const { data, error } = await supabase.from('personas').select('name').eq('id', personaId).eq('user_id', userId).maybeSingle();
  if (error) {
    logger.error('[pipeline] persona name failed', error);
    return null;
  }
  return typeof data?.name === 'string' ? data.name : null;
}

export async function loadKeyName(supabase: SupabaseClient, userId: string, keyId: string | null): Promise<string | null> {
  if (keyId === null) return null;
  const { data, error } = await supabase.from('user_api_keys').select('name').eq('id', keyId).eq('user_id', userId).maybeSingle();
  if (error) {
    logger.error('[pipeline] key name failed', error);
    return null;
  }
  return typeof data?.name === 'string' ? data.name : null;
}
