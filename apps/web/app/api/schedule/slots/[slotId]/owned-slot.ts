import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { isPersonaAllowed } from '@/lib/api-keys';
import { canStartOperation, reachableByOperation } from '@/lib/contracts/slot-lifecycle';
import { resolveSlotUuid } from '@/lib/schedule-slot-id';
import { ERROR_CODES } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { SCHEDULE_ACCOUNT_COLUMNS } from '@/lib/contracts/providers';
import { PublishPlanError } from '@/lib/publisher/plan';
import { validateStoredPublishSlot } from '@/lib/publisher/required-fields';
import type { SupabaseClient } from '@supabase/supabase-js';

interface SlotRow {
  id: string;
  schedule_id: string;
  status: string;
  title: string | null;
  description: string | null;
  slot_at: string;
  media_ref: string | null;
  media_kind: string | null;
  media_content_type: string | null;
  media_expires_at: string | null;
  first_comment: string | null;
  youtube_tags: string[] | null;
  youtube_privacy: string | null;
  thumbnail_upload_id: string | null;
  script_id: string | null;
}

interface ScheduleRow {
  id: string;
  user_id: string;
  persona_id: string | null;
  publish_mode: string | null;
  providers: string[] | null;
  pinterest_board_id: string | null;
  [column: string]: unknown;
}

export interface OwnedSlot {
  slot: SlotRow;
  schedule: ScheduleRow;
  publishMode: 'scheduled' | 'asap';
}

export async function loadOwnedSlot(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  slotId: string,
  userId: string,
  personaScope: readonly string[] | null,
): Promise<OwnedSlot | { error: NextResponse }> {
  const { data: slot, error } = await supabase
    .from('scheduled_posts')
    .select('id, schedule_id, status, title, description, slot_at, media_ref, media_kind, media_content_type, media_expires_at, first_comment, youtube_tags, youtube_privacy, thumbnail_upload_id, script_id')
    .eq('id', slotId)
    .eq('user_id', userId)
    .single();
  if (error) {
    if ((error as { code?: string }).code === 'PGRST116') {
      return { error: apiErrorResponse(404, 'Slot not found.', { route: 'SLOT_OPS /api/schedule/slots' }) };
    }
    logger.error('[api/schedule/slots] slot lookup failed', error);
    return {
      error: apiErrorResponse(500, 'Failed to load post.', {
        route: 'SLOT_OPS /api/schedule/slots',
        cause: error,
      }),
    };
  }
  if (!slot) {
    return { error: apiErrorResponse(404, 'Slot not found.', { route: 'SLOT_OPS /api/schedule/slots' }) };
  }
  const row = slot as SlotRow;
  const { data: schedule, error: scheduleError } = await supabase
    .from('schedules')
    .select(['id', 'user_id', 'persona_id', 'publish_mode', 'providers', 'pinterest_board_id', ...Object.values(SCHEDULE_ACCOUNT_COLUMNS)].join(', '))
    .eq('id', row.schedule_id)
    .maybeSingle();
  if (scheduleError) {
    logger.error('[api/schedule/slots] schedule lookup failed', scheduleError);
    return {
      error: apiErrorResponse(500, 'Failed to load post.', {
        route: 'SLOT_OPS /api/schedule/slots',
        cause: scheduleError,
      }),
    };
  }
  const scheduleRow = schedule as ScheduleRow | null;
  if (
    !scheduleRow ||
    scheduleRow.user_id !== userId ||
    (personaScope !== null && scheduleRow.persona_id !== null && scheduleRow.persona_id !== undefined && !isPersonaAllowed(personaScope, scheduleRow.persona_id))
  ) {
    return { error: apiErrorResponse(404, 'Slot not found.', { route: 'SLOT_OPS /api/schedule/slots' }) };
  }
  const publishMode = scheduleRow.publish_mode === 'asap' ? 'asap' : 'scheduled';
  return { slot: row, schedule: scheduleRow, publishMode };
}

export interface SlotRouteContext {
  params: Promise<{ slotId: string }>;
}

const APPROVAL_VERB = { approve: 'approved', reject: 'rejected' } as const;

export function notAwaitingApproval(
  route: string,
  operation: 'approve' | 'reject',
  status: string,
): NextResponse {
  return apiErrorResponse(409, `Only an awaiting-approval slot can be ${APPROVAL_VERB[operation]}.`, {
    route,
    code: ERROR_CODES.SLOT_NOT_AWAITING_APPROVAL,
    metadata: { status },
    extra: { status, reachableByOperation: reachableByOperation(status) },
  });
}

export async function loadAwaitingApprovalSlot(
  context: SlotRouteContext,
  userId: string,
  personaScope: readonly string[] | null,
  route: string,
  operation: 'approve' | 'reject',
): Promise<OwnedSlot | { error: NextResponse }> {
  const supabase = await createSupabaseServerClient();
  const resolvedSlotId = resolveSlotUuid((await context.params).slotId);
  if (resolvedSlotId === null) {
    return { error: apiErrorResponse(404, 'Slot not found.', { route }) };
  }
  const owned = await loadOwnedSlot(supabase, resolvedSlotId, userId, personaScope);
  if ('error' in owned) return owned;
  if (!canStartOperation(operation, owned.slot.status)) {
    return { error: notAwaitingApproval(route, operation, owned.slot.status) };
  }
  return owned;
}

export function fieldForPlanError(message: string): string {
  if (message.includes('description')) return 'description';
  if (message.includes('tag')) return 'tags';
  if (message.includes('board')) return 'pinterestBoardId';
  if (message.includes('account')) return 'accounts';
  if (message.includes('provider')) return 'providers';
  if (message.includes('title')) return 'title';
  if (message.includes('media')) return 'media';
  return 'publishing';
}

export async function validateOwnedSlotPlan(
  supabase: SupabaseClient,
  owned: OwnedSlot,
  route: string,
  titleOverride?: string,
  mediaOverride?: { mediaKind: string; mediaRef: string },
  descriptionOverride?: string,
): Promise<NextResponse | null> {
  try {
    const storedDescription = owned.slot.description;
    const description = descriptionOverride === undefined ? storedDescription : descriptionOverride;
    await validateStoredPublishSlot(
      supabase,
      {
        ...owned.slot,
        title: titleOverride ?? owned.slot.title,
        description,
        ...(mediaOverride === undefined
          ? {}
          : { media_kind: mediaOverride.mediaKind, media_ref: mediaOverride.mediaRef }),
      },
      owned.schedule,
    );
    return null;
  } catch (error) {
    if (error instanceof PublishPlanError) {
      return apiErrorResponse(409, error.message, {
        route,
        code: ERROR_CODES.VALIDATION_FAILED,
        field: fieldForPlanError(error.message),
      });
    }
    logger.error('[api/schedule/slots] publish plan validation failed', error);
    return apiErrorResponse(500, 'Failed to validate post.', { route, cause: error });
  }
}
