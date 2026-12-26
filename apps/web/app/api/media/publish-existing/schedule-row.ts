import type { NextResponse } from 'next/server';

import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { scheduleAccountColumns } from './account-columns';
import { SCHEDULE_PK_CONSTRAINT, violatedConstraint } from './constraint-violations';
import type { PublishExistingContext } from './context';
import { discardStagedImage, stageSlotMedia, type StagedSlotMedia } from './slot-media';

interface ScheduleRowFields {
  times: string[];
  timezone: string;
  publishMode: 'asap' | 'scheduled';
}

export async function insertScheduleRow(
  ctx: PublishExistingContext,
  scheduleId: string,
  fields: ScheduleRowFields,
  replay: () => Promise<NextResponse | null>,
): Promise<{ media: StagedSlotMedia } | { error: NextResponse }> {
  const { supabase, userId, input, accountIds, route } = ctx;
  const staged = await stageSlotMedia(ctx);
  if ('error' in staged) return staged;
  const media = staged.media;

  const { error: scheduleError } = await supabase.from('schedules').insert({
    id: scheduleId,
    user_id: userId,
    persona_id: input.personaId,
    providers: input.publishing.providers,
    ...scheduleAccountColumns(accountIds),
    pinterest_board_id: input.publishing.pinterestBoardId,
    days_of_week: null,
    start_hour: null,
    end_hour: null,
    posts_per_day: 1,
    times: fields.times,
    timezone: fields.timezone,
    scheduled_at: null,
    active: true,
    publish_mode: fields.publishMode,
  });
  if (!scheduleError) return { media };

  await discardStagedImage(supabase, media, scheduleId, userId);
  if (violatedConstraint(scheduleError) === SCHEDULE_PK_CONSTRAINT) {
    const replayed = await replay();
    if (replayed !== null) return { error: replayed };
  }
  logger.error('[publish-existing] schedule insert failed', scheduleError, { schedule_id: scheduleId, user_id: userId });
  return {
    error: apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
    }),
  };
}
