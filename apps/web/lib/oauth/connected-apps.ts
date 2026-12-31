import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { ConnectedApp } from '@/lib/connected-apps-client';
import type { Database } from '@/lib/supabase/database.gen';
import { sanitizeClientName } from './client-name';
import { isCimdClientId } from './clients';

type Service = SupabaseClient<Database>;

const ACTIVE_TOKENS_LIMIT = 500;

function uniqueHosts(uris: readonly string[]): string[] {
  const hosts = new Set<string>();
  for (const uri of uris) {
    if (URL.canParse(uri)) hosts.add(new URL(uri).host);
  }
  return [...hosts];
}

export async function listConnectedApps(supabase: Service, userId: string, now = new Date()): Promise<ConnectedApp[]> {
  const tokens = await supabase
    .from('mcp_oauth_refresh_tokens')
    .select('client_id, created_at')
    .eq('user_id', userId)
    .is('consumed_at', null)
    .gt('expires_at', now.toISOString())
    .order('created_at', { ascending: false })
    .limit(ACTIVE_TOKENS_LIMIT);
  if (tokens.error !== null) throw tokens.error;

  const lastAccess = new Map<string, string>();
  for (const token of tokens.data) {
    if (!lastAccess.has(token.client_id)) lastAccess.set(token.client_id, token.created_at);
  }
  if (lastAccess.size === 0) return [];

  const clients = await supabase
    .from('mcp_oauth_clients')
    .select('client_id, client_name, redirect_uris')
    .in('client_id', [...lastAccess.keys()]);
  if (clients.error !== null) throw clients.error;
  const registered = new Map(clients.data.map((client) => [client.client_id, client]));

  return [...lastAccess].map(([clientId, lastAccessAt]) => {
    const client = registered.get(clientId);
    const uris = client?.redirect_uris ?? (isCimdClientId(clientId) ? [clientId] : []);
    return {
      clientId,
      name: sanitizeClientName(client?.client_name, 'MCP client'),
      hosts: uniqueHosts(uris),
      lastAccessAt,
    };
  });
}

export async function disconnectApp(supabase: Service, userId: string, clientId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('disconnect_mcp_client', {
    p_user_id: userId,
    p_client_id: clientId,
  });
  if (error !== null) throw error;
  return data === true;
}
