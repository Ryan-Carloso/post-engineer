import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { rollbackStoragePath } from '@/lib/persona-photo';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

export interface CreatedPersona {
  userId: string;
  personaId: string;
  photoPath: string | null;
}

export async function rollbackCreatedPersona(
  supabase: SupabaseClient,
  created: CreatedPersona,
  failureMessage: string,
): Promise<void> {
  const { error } = await createSupabaseServiceClient()
    .from('personas')
    .delete()
    .eq('id', created.personaId)
    .eq('user_id', created.userId);
  if (error) {
    logger.error(failureMessage, error, { personaId: created.personaId });
  }
  await rollbackStoragePath(supabase, created.photoPath);
}
