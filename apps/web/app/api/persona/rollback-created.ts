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
  const service = createSupabaseServiceClient();

  const { data: scheduleRows, error: schedulesSelectError } = await service
    .from('schedules')
    .select('id')
    .eq('persona_id', created.personaId)
    .eq('user_id', created.userId);
  if (schedulesSelectError) {
    logger.error(failureMessage, schedulesSelectError, { persona_id: created.personaId, step: 'schedules-select' });
  }
  const scheduleIds = (Array.isArray(scheduleRows) ? scheduleRows : [])
    .map((row) => (typeof row === 'object' && row !== null ? (row as { id: unknown }).id : null))
    .filter((id): id is string => typeof id === 'string');

  if (scheduleIds.length > 0) {
    const { error: slotsError } = await service
      .from('scheduled_posts')
      .delete()
      .in('schedule_id', scheduleIds)
      .eq('user_id', created.userId);
    if (slotsError) {
      logger.error(failureMessage, slotsError, { persona_id: created.personaId, step: 'scheduled_posts' });
    }
  }

  const { error: metricsError } = await service
    .from('post_metrics')
    .delete()
    .eq('persona_id', created.personaId)
    .eq('user_id', created.userId);
  if (metricsError) {
    logger.error(failureMessage, metricsError, { persona_id: created.personaId, step: 'post_metrics' });
  }

  const { error: schedulesDeleteError } = await service
    .from('schedules')
    .delete()
    .eq('persona_id', created.personaId)
    .eq('user_id', created.userId);
  if (schedulesDeleteError) {
    logger.error(failureMessage, schedulesDeleteError, { persona_id: created.personaId, step: 'schedules' });
  }

  const { error } = await service
    .from('personas')
    .delete()
    .eq('id', created.personaId)
    .eq('user_id', created.userId);
  if (error) {
    logger.error(failureMessage, error, { persona_id: created.personaId });
  }
  await rollbackStoragePath(supabase, created.photoPath);
}
