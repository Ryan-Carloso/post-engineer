import 'server-only';

import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { parsePersonaBibleValue, type PersonaBible } from '@/lib/contracts/persona-bible';
import { personaNotFound } from '@/lib/persona-route-auth';

export interface StoredPersonaBible {
  name: string;
  bible: PersonaBible | null;
  bibleUpdatedAt: string | null;
}

export async function loadPersonaBible(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  route: string,
): Promise<StoredPersonaBible | NextResponse> {
  const { data, error } = await supabase
    .from('personas')
    .select('id, name, bible, bible_updated_at')
    .eq('id', personaId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    logger.error('[persona-bible] persona lookup failed', { persona_id: personaId, code: error.code });
    return apiErrorResponse(500, 'Failed to load persona.', { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
  if (data === null) return personaNotFound(route);
  const name = typeof data.name === 'string' ? data.name : '';
  const stored: unknown = data.bible;
  const bibleUpdatedAt = typeof data.bible_updated_at === 'string' ? data.bible_updated_at : null;
  if (stored === null || stored === undefined) return { name, bible: null, bibleUpdatedAt };
  const parsed = parsePersonaBibleValue(stored, 'bible');
  if (!parsed.ok) {
    logger.error('[persona-bible] stored bible failed validation', { persona_id: personaId, problem: parsed.error });
    return apiErrorResponse(500, 'The stored persona bible is invalid.', { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
  return { name, bible: parsed.value, bibleUpdatedAt };
}
