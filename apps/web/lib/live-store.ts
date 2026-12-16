import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import type { LiveDestinationStatus, LiveProvider, LiveSessionStatus } from '@/lib/contracts/live';

export interface LiveSessionRow {
  id: string;
  user_id: string;
  persona_id: string | null;
  title: string;
  description: string;
  status: LiveSessionStatus;
  pairing_code_hash: string | null;
  pairing_expires_at: string | null;
  pairing_used_at: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  ended_at: string | null;
}

export interface LiveDestinationRow {
  id: string;
  session_id: string;
  user_id: string;
  provider: LiveProvider;
  provider_account_id: string;
  external_id: string | null;
  external_stream_id: string | null;
  status: LiveDestinationStatus;
  encrypted_connection: string | null;
  permalink: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  ended_at: string | null;
}

export interface LiveSessionWithDestinations {
  session: LiveSessionRow;
  destinations: LiveDestinationRow[];
}

type LiveSessionPatch = Partial<
  Pick<
    LiveSessionRow,
    'status' | 'pairing_code_hash' | 'pairing_expires_at' | 'pairing_used_at' | 'started_at' | 'ended_at'
  >
>;

type LiveDestinationPatch = Partial<
  Pick<
    LiveDestinationRow,
    'external_id' | 'external_stream_id' | 'status' | 'encrypted_connection' | 'permalink' | 'error' | 'ended_at'
  >
>;

export interface LiveStore {
  findActiveSession(userId: string): Promise<LiveSessionRow | null>;
  insertSession(row: {
    user_id: string;
    persona_id: string | null;
    title: string;
    description: string;
    status: LiveSessionStatus;
  }): Promise<LiveSessionRow>;
  insertDestinations(
    rows: Array<{
      session_id: string;
      user_id: string;
      provider: LiveProvider;
      provider_account_id: string;
      status: LiveDestinationStatus;
    }>,
  ): Promise<LiveDestinationRow[]>;
  updateSession(id: string, userId: string, patch: LiveSessionPatch): Promise<void>;
  updateDestination(id: string, userId: string, patch: LiveDestinationPatch): Promise<void>;
  getSession(userId: string, id: string): Promise<LiveSessionWithDestinations | null>;
  getSessionByPairingHash(hash: string): Promise<LiveSessionWithDestinations | null>;
  claimPairing(id: string, hash: string, nowIso: string): Promise<boolean>;
  accountExists(userId: string, provider: LiveProvider, accountId: string): Promise<boolean>;
  personaExists(userId: string, personaId: string): Promise<boolean>;
  accountBoundToPersona(personaId: string, provider: LiveProvider, accountId: string): Promise<boolean>;
  getRumbleConnection(userId: string, accountId: string): Promise<string | null | undefined>;
  setRumbleConnection(userId: string, accountId: string, encrypted: string): Promise<boolean>;
}

const SESSION_COLUMNS =
  'id, user_id, persona_id, title, description, status, pairing_code_hash, pairing_expires_at, pairing_used_at, created_at, updated_at, started_at, ended_at';
const DESTINATION_COLUMNS =
  'id, session_id, user_id, provider, provider_account_id, external_id, external_stream_id, status, encrypted_connection, permalink, error, created_at, updated_at, ended_at';

function fail(action: string, message: string): Error {
  return new Error(`Failed to ${action}: ${message}`);
}

export function createLiveStore(supabase: SupabaseClient<Database>): LiveStore {
  async function destinationsOf(sessionId: string): Promise<LiveDestinationRow[]> {
    const { data, error } = await supabase
      .from('live_destinations')
      .select(DESTINATION_COLUMNS)
      .eq('session_id', sessionId)
      .order('created_at', { ascending: true });
    if (error) throw fail('load live destinations', error.message);
    if (data === null) throw fail('load live destinations', 'no rows returned');
    return data as LiveDestinationRow[];
  }

  return {
    async findActiveSession(userId) {
      const { data, error } = await supabase
        .from('live_sessions')
        .select(SESSION_COLUMNS)
        .eq('user_id', userId)
        .in('status', ['created', 'live'])
        .maybeSingle();
      if (error) throw fail('load the active live session', error.message);
      return data === null ? null : (data as LiveSessionRow);
    },
    async insertSession(row) {
      const { data, error } = await supabase
        .from('live_sessions')
        .insert(row)
        .select(SESSION_COLUMNS)
        .single();
      if (error) throw fail('create the live session', error.message);
      return data as LiveSessionRow;
    },
    async insertDestinations(rows) {
      const { data, error } = await supabase
        .from('live_destinations')
        .insert(rows)
        .select(DESTINATION_COLUMNS);
      if (error) throw fail('create the live destinations', error.message);
      if (data === null) throw fail('create the live destinations', 'no rows returned');
      return data as LiveDestinationRow[];
    },
    async updateSession(id, userId, patch) {
      const { error } = await supabase
        .from('live_sessions')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', userId);
      if (error) throw fail('update the live session', error.message);
    },
    async updateDestination(id, userId, patch) {
      const { error } = await supabase
        .from('live_destinations')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', userId);
      if (error) throw fail('update the live destination', error.message);
    },
    async getSession(userId, id) {
      const { data, error } = await supabase
        .from('live_sessions')
        .select(SESSION_COLUMNS)
        .eq('id', id)
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw fail('load the live session', error.message);
      if (data === null) return null;
      const session = data as LiveSessionRow;
      return { session, destinations: await destinationsOf(session.id) };
    },
    async getSessionByPairingHash(hash) {
      const { data, error } = await supabase
        .from('live_sessions')
        .select(SESSION_COLUMNS)
        .eq('pairing_code_hash', hash)
        .maybeSingle();
      if (error) throw fail('load the live session', error.message);
      if (data === null) return null;
      const session = data as LiveSessionRow;
      return { session, destinations: await destinationsOf(session.id) };
    },
    async claimPairing(id, hash, nowIso) {
      const { data, error } = await supabase
        .from('live_sessions')
        .update({ pairing_used_at: nowIso, updated_at: nowIso })
        .eq('id', id)
        .eq('pairing_code_hash', hash)
        .is('pairing_used_at', null)
        .gt('pairing_expires_at', nowIso)
        .select('id');
      if (error) throw fail('claim the pairing code', error.message);
      if (data === null) throw fail('claim the pairing code', 'no rows returned');
      return data.length === 1;
    },
    async accountExists(userId, provider, accountId) {
      const { data, error } = await supabase
        .from('social_accounts')
        .select('id')
        .eq('user_id', userId)
        .eq('provider', provider)
        .eq('provider_account_id', accountId)
        .maybeSingle();
      if (error) throw fail('load the connected account', error.message);
      return data !== null;
    },
    async personaExists(userId, personaId) {
      const { data, error } = await supabase
        .from('personas')
        .select('id')
        .eq('id', personaId)
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw fail('load the persona', error.message);
      return data !== null;
    },
    async accountBoundToPersona(personaId, provider, accountId) {
      const { data, error } = await supabase
        .from('persona_default_accounts')
        .select('persona_id')
        .eq('persona_id', personaId)
        .eq('provider', provider)
        .eq('provider_account_id', accountId)
        .maybeSingle();
      if (error) throw fail('load the persona account binding', error.message);
      return data !== null;
    },
    async getRumbleConnection(userId, accountId) {
      const { data, error } = await supabase
        .from('social_accounts')
        .select('encrypted_rumble_live_connection')
        .eq('user_id', userId)
        .eq('provider', 'rumble')
        .eq('provider_account_id', accountId)
        .maybeSingle();
      if (error) throw fail('load the Rumble live connection', error.message);
      if (data === null) return undefined;
      return data.encrypted_rumble_live_connection;
    },
    async setRumbleConnection(userId, accountId, encrypted) {
      const { data, error } = await supabase
        .from('social_accounts')
        .update({ encrypted_rumble_live_connection: encrypted, updated_at: new Date().toISOString() })
        .eq('user_id', userId)
        .eq('provider', 'rumble')
        .eq('provider_account_id', accountId)
        .select('id');
      if (error) throw fail('save the Rumble live connection', error.message);
      if (data === null) throw fail('save the Rumble live connection', 'no rows returned');
      return data.length === 1;
    },
  };
}
