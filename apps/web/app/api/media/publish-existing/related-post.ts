import type { SupabaseClient } from '@supabase/supabase-js';

import { isPersonaAllowed } from '@/lib/api-keys';
import { logger } from '@/lib/logger';

export type RelatedPostCheck = 'ok' | 'not_found' | 'not_youtube' | 'error';

export interface RelatedPostQuery {
  relatedPostId: string;
  userId: string;
  personaScope: readonly string[] | null | undefined;
}

export async function checkRelatedPost(supabase: SupabaseClient, query: RelatedPostQuery): Promise<RelatedPostCheck> {
  const { data: slot, error: slotError } = await supabase
    .from('scheduled_posts')
    .select('id, schedule_id')
    .eq('id', query.relatedPostId)
    .eq('user_id', query.userId)
    .maybeSingle();
  if (slotError !== null) {
    logger.error('[related-post] slot lookup failed', slotError, { relatedPostId: query.relatedPostId });
    return 'error';
  }
  if (slot === null) return 'not_found';

  const { data: schedule, error: scheduleError } = await supabase
    .from('schedules')
    .select('persona_id, providers')
    .eq('id', slot.schedule_id)
    .maybeSingle();
  if (scheduleError !== null) {
    logger.error('[related-post] schedule lookup failed', scheduleError, { relatedPostId: query.relatedPostId });
    return 'error';
  }
  if (schedule === null) return 'not_found';

  const personaId: unknown = schedule.persona_id;
  const scoped = query.personaScope !== null && query.personaScope !== undefined;
  if (scoped && (typeof personaId !== 'string' || !isPersonaAllowed(query.personaScope, personaId))) {
    return 'not_found';
  }
  const providers: unknown = schedule.providers;
  return Array.isArray(providers) && providers.includes('youtube') ? 'ok' : 'not_youtube';
}
