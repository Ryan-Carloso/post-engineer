import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireWebSession } from '@/lib/request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { apiErrorResponse } from '@/lib/api-error';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { resolveSlotUuid } from '@/lib/schedule-slot-id';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import type { SlotRouteContext } from '../owned-slot';

const ROUTE = 'POST /api/schedule/slots/[slotId]/dismiss-attention';

const DismissBodySchema = z.object({
  provider: z.string().min(1).max(64),
  accountId: z.string().max(256),
  code: z.string().min(1).max(128),
}).strict();

async function postHandler(request: Request, context: SlotRouteContext): Promise<NextResponse> {
  const { auth, error: authError } = await requireWebSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.slotAttentionDismiss, auth.userId);
  if (limited) return limited;
  const slotId = resolveSlotUuid((await context.params).slotId);
  if (slotId === null) return apiErrorResponse(404, 'Slot not found.', { route: ROUTE });

  const rawBody: unknown = await request.json().catch(() => null);
  const parsed = DismissBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join('.') ?? 'provider';
    return apiErrorResponse(400, 'A provider, account and failure code are required.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: field === '' ? 'provider' : field,
    });
  }

  const supabase = await createSupabaseServerClient();
  const { data: slot, error: slotError } = await supabase
    .from('scheduled_posts')
    .select('id')
    .eq('id', slotId)
    .eq('user_id', auth.userId)
    .maybeSingle();
  if (slotError) {
    logger.error('[api/schedule/slots] dismiss slot lookup failed', slotError, { slotId, user_id: auth.userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), { route: ROUTE, code: ERROR_CODES.INTERNAL_ERROR });
  }
  if (!slot) return apiErrorResponse(404, 'Slot not found.', { route: ROUTE });

  const { error } = await supabase
    .from('slot_attention_dismissals')
    .upsert(
      {
        user_id: auth.userId,
        slot_id: slotId,
        provider: parsed.data.provider,
        account_id: parsed.data.accountId,
        code: parsed.data.code,
      },
      { onConflict: 'user_id,slot_id,provider,account_id,code', ignoreDuplicates: true },
    );
  if (error) {
    logger.error('[api/schedule/slots] dismiss failed', error, { slotId, user_id: auth.userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), { route: ROUTE, code: ERROR_CODES.INTERNAL_ERROR });
  }
  return NextResponse.json({ success: true });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
