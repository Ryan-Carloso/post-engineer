import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  IdentityCardSchema,
  parseIdentityCardValue,
  type IdentityCard,
  type PersonaIdentityCardVersion,
} from '@/lib/contracts/persona-identity-card';
import { logger } from '@/lib/logger';

const VersionRowSchema = z.object({
  version: z.number().int().positive(),
  card: z.unknown(),
  author: z.enum(['owner', 'agent', 'migration']),
  restored_from: z.number().int().positive().nullable(),
  created_at: z.string(),
});

export class IdentityCardHistoryError extends Error {
  constructor(
    readonly code: 'not_found' | 'storage' | 'invalid' | 'purge_failed',
    message: string,
  ) {
    super(message);
    this.name = 'IdentityCardHistoryError';
  }
}

function versionFromRow(raw: unknown): PersonaIdentityCardVersion {
  const row = VersionRowSchema.safeParse(raw);
  if (!row.success) throw new IdentityCardHistoryError('storage', 'identity card history returned an unexpected shape');
  const card = row.data.card === null ? null : parseIdentityCardValue(row.data.card, 'identityCard');
  if (card !== null && !card.ok) throw new IdentityCardHistoryError('storage', 'a stored identity card version is invalid');
  return {
    version: row.data.version,
    card: card === null ? null : card.value,
    author: row.data.author,
    restoredFrom: row.data.restored_from,
    createdAt: row.data.created_at,
  };
}

async function maxVersion(supabase: SupabaseClient, userId: string, personaId: string): Promise<number> {
  const { data, error } = await supabase
    .from('persona_identity_card_versions')
    .select('version')
    .eq('persona_id', personaId)
    .eq('user_id', userId);
  if (error) throw new IdentityCardHistoryError('storage', `identity card history read failed: ${error.message}`);
  const parsed = z.array(z.object({ version: z.number().int().positive() })).safeParse(data);
  if (!parsed.success) throw new IdentityCardHistoryError('storage', 'identity card history returned an unexpected shape');
  return parsed.data.reduce((max, row) => Math.max(max, row.version), 0);
}

export async function listIdentityCardVersions(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
): Promise<PersonaIdentityCardVersion[] | null> {
  const persona = await supabase
    .from('personas')
    .select('id')
    .eq('id', personaId)
    .eq('user_id', userId)
    .maybeSingle();
  if (persona.error) throw new IdentityCardHistoryError('storage', `persona lookup failed: ${persona.error.message}`);
  if (persona.data === null) return null;
  const { data, error } = await supabase
    .from('persona_identity_card_versions')
    .select('version, card, author, restored_from, created_at')
    .eq('persona_id', personaId)
    .eq('user_id', userId)
    .order('version', { ascending: false });
  if (error) throw new IdentityCardHistoryError('storage', `identity card history read failed: ${error.message}`);
  if (!Array.isArray(data)) throw new IdentityCardHistoryError('storage', 'identity card history returned an unexpected shape');
  return data.map(versionFromRow);
}

async function purgeOlderIdentityCardVersions(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  version: number,
): Promise<void> {
  const { error } = await supabase
    .from('persona_identity_card_versions')
    .delete()
    .eq('persona_id', personaId)
    .eq('user_id', userId)
    .lt('version', version);
  if (error) throw new IdentityCardHistoryError('purge_failed', `identity card history purge failed: ${error.message}`);
}

export async function recordIdentityCardVersion(
  supabase: SupabaseClient,
  input: {
    userId: string;
    personaId: string;
    card: IdentityCard | null;
    author: 'owner' | 'agent';
    restoredFrom?: number | null;
  },
): Promise<number> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const version = (await maxVersion(supabase, input.userId, input.personaId)) + 1;
    const { error } = await supabase.from('persona_identity_card_versions').insert({
      persona_id: input.personaId,
      user_id: input.userId,
      version,
      card: input.card,
      author: input.author,
      restored_from: input.restoredFrom ?? null,
      created_at: new Date().toISOString(),
    });
    if (!error) {
      if (input.card === null) await purgeOlderIdentityCardVersions(supabase, input.userId, input.personaId, version);
      return version;
    }
    if (error.code !== '23505' || attempt === 3) {
      throw new IdentityCardHistoryError('storage', `identity card history insert failed: ${error.message}`);
    }
  }
  throw new IdentityCardHistoryError('storage', 'identity card history insert failed');
}

export async function rollbackIdentityCard(
  supabase: SupabaseClient,
  input: { userId: string; personaId: string; version: number },
): Promise<{ card: IdentityCard; version: number | null; restoredFrom: number }> {
  const { data, error } = await supabase
    .from('persona_identity_card_versions')
    .select('version, card, author, restored_from, created_at')
    .eq('persona_id', input.personaId)
    .eq('user_id', input.userId)
    .eq('version', input.version)
    .maybeSingle();
  if (error) throw new IdentityCardHistoryError('storage', `identity card version read failed: ${error.message}`);
  if (data === null) throw new IdentityCardHistoryError('not_found', 'identity card version not found');
  const target = versionFromRow(data);
  if (target.card === null) throw new IdentityCardHistoryError('invalid', 'a cleared identity card version cannot be restored');
  const parsed = IdentityCardSchema.safeParse(target.card);
  if (!parsed.success) throw new IdentityCardHistoryError('invalid', 'the identity card version is invalid');
  const { error: updateError } = await supabase
    .from('personas')
    .update({ identity_card: parsed.data })
    .eq('id', input.personaId)
    .eq('user_id', input.userId);
  if (updateError) throw new IdentityCardHistoryError('storage', `identity card rollback failed: ${updateError.message}`);
  let newVersion: number | null;
  try {
    newVersion = await recordIdentityCardVersion(supabase, {
      userId: input.userId,
      personaId: input.personaId,
      card: parsed.data,
      author: 'owner',
      restoredFrom: target.version,
    });
  } catch (error) {
    logger.error('[persona-identity-card] rollback history write failed; identity card already restored', undefined, {
      personaId: input.personaId,
      code: error instanceof IdentityCardHistoryError ? error.code : 'unknown',
    });
    newVersion = null;
  }
  return { card: parsed.data, version: newVersion, restoredFrom: target.version };
}
