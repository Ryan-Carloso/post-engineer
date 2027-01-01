import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { mapWithConcurrency } from '@/lib/concurrency';
import { disconnectApp } from '@/lib/oauth/connected-apps';
import type { Database } from '@/lib/supabase/database.gen';

type Service = SupabaseClient<Database>;

const TOKEN_PAGE_SIZE = 500;
const DISCONNECT_CONCURRENCY = 5;

export interface RevokedAccess {
  apiKeys: number;
  apps: number;
}

async function revokeApiKeys(supabase: Service, userId: string, now: Date): Promise<number> {
  const { error, count } = await supabase
    .from('user_api_keys')
    .update({ revoked_at: now.toISOString() }, { count: 'exact' })
    .eq('user_id', userId)
    .is('revoked_at', null);
  if (error !== null) throw error;
  return count === null ? 0 : count;
}

async function disconnectAllApps(supabase: Service, userId: string): Promise<number> {
  const disconnected = new Set<string>();
  for (;;) {
    const { data, error } = await supabase
      .from('mcp_oauth_refresh_tokens')
      .select('client_id')
      .eq('user_id', userId)
      .limit(TOKEN_PAGE_SIZE);
    if (error !== null) throw error;
    const clientIds = [...new Set(data.map((token) => token.client_id))];
    if (clientIds.length === 0) return disconnected.size;
    if (clientIds.every((clientId) => disconnected.has(clientId))) {
      throw new Error('connected apps are still signed in after the disconnect');
    }
    await mapWithConcurrency(clientIds, DISCONNECT_CONCURRENCY, (clientId) => disconnectApp(supabase, userId, clientId));
    for (const clientId of clientIds) disconnected.add(clientId);
  }
}

export async function revokeAllAccess(supabase: Service, userId: string, now = new Date()): Promise<RevokedAccess> {
  const apiKeys = await revokeApiKeys(supabase, userId, now);
  const apps = await disconnectAllApps(supabase, userId);
  return { apiKeys, apps };
}
