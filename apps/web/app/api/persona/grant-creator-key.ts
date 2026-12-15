import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { rollbackCreatedPersona, type CreatedPersona } from './rollback-created';

export interface PersonaCreator {
  isApiKey?: boolean;
  keyId?: string;
}

async function grantToKey(keyId: string | undefined, created: CreatedPersona): Promise<{ cause: unknown } | null> {
  if (keyId === undefined) return { cause: new Error('API key id is missing.') };
  const { error } = await createSupabaseServiceClient().rpc('grant_created_persona_to_api_key', {
    p_user_id: created.userId,
    p_api_key_id: keyId,
    p_persona_id: created.personaId,
  });
  return error === null ? null : { cause: error };
}

export type GrantCreatorKeyResult = { ok: true } | { ok: false; cause: unknown };

export async function grantCreatorKey(
  supabase: SupabaseClient,
  creator: PersonaCreator,
  created: CreatedPersona,
): Promise<GrantCreatorKeyResult> {
  if (creator.isApiKey !== true) return { ok: true };
  const failure = await grantToKey(creator.keyId, created);
  if (failure === null) return { ok: true };
  logger.error('[api/persona] key grant failed; rolling back creation', failure.cause, {
    keyId: creator.keyId,
    personaId: created.personaId,
  });
  await rollbackCreatedPersona(supabase, created, '[api/persona] creation rollback failed after key grant');
  return { ok: false, cause: failure.cause };
}
