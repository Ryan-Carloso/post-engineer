import 'server-only';

import type { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { personaNotFound } from '@/lib/persona-route-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

export async function refuseAgentBibleWriteOnRealPerson(userId: string, personaId: string, route: string): Promise<NextResponse | null> {
  const { data, error } = await createSupabaseServiceClient()
    .from('personas')
    .select('is_real_person')
    .eq('id', personaId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    logger.error('[persona-bible] real-person lookup failed', { personaId, code: error.code });
    return apiErrorResponse(500, 'Failed to load persona.', { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
  if (data === null) return personaNotFound(route);
  if (!data.is_real_person) return null;
  return apiErrorResponse(
    403,
    'This persona is a real person: an agent cannot write its bible. Propose a change backed by a clear test with persona_bible_write (action: propose); the owner approves it in the app.',
    { route, code: ERROR_CODES.REAL_PERSON_OWNER_ONLY, field: 'personaId' },
  );
}
