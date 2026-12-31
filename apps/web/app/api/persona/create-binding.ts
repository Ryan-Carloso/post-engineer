import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { ERROR_CODES } from '@/lib/error-codes';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import {
  setPersonaDefaultAccounts,
  type PersonaDefaultAccounts,
} from '@/lib/persona-publishing-accounts';
import { rollbackCreatedPersona } from './rollback-created';

export async function savePersonaBinding(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  binding: PersonaDefaultAccounts,
  photoPathToRollback: string | null,
): Promise<
  | { ok: true }
  | { ok: false; status: number; code: string; error: string; cause: unknown }
> {
  try {
    await setPersonaDefaultAccounts({ supabase: createSupabaseServiceClient(), userId, personaId, accounts: binding });
    return { ok: true };
  } catch (error) {
    logger.error('[api/persona] persona binding save failed; rolling back creation', error, { persona_id: personaId });
    await rollbackCreatedPersona(
      supabase,
      { userId, personaId, photoPath: photoPathToRollback },
      '[api/persona] creation rollback failed after binding save',
    );
    const code = (error as { code?: string } | null)?.code;
    if (code === ERROR_CODES.PERSONA_NOT_FOUND) {
      return { ok: false, status: 404, code, error: error instanceof Error ? error.message : 'Persona not found.', cause: error };
    }
    if (code === ERROR_CODES.INVALID_PROVIDER_ACCOUNT || code === ERROR_CODES.VALIDATION_FAILED) {
      return { ok: false, status: 400, code, error: error instanceof Error ? error.message : 'Failed to bind publishing accounts to the persona.', cause: error };
    }
    return { ok: false, status: 500, code: ERROR_CODES.INTERNAL_ERROR, error: 'Failed to bind publishing accounts to the persona.', cause: error };
  }
}
