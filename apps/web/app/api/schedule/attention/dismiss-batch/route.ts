import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireWebSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { resolveSlotUuid } from '@/lib/schedule-slot-id';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { POST_BODY_MAX_BYTES, readRequestJson } from '@/lib/request-body';

const ROUTE = 'POST /api/schedule/attention/dismiss-batch';
const MAX_ITEMS = 200;

const DismissBatchBodySchema = z.object({
  items: z.array(
    z.object({
      slotId: z.string().min(1).max(256),
      provider: z.string().min(1).max(64),
      accountId: z.string().max(256),
      code: z.string().min(1).max(128),
    }).strict(),
  ).min(1).max(MAX_ITEMS),
}).strict();

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireWebSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.attentionDismissBatch, auth.userId);
  if (limited) return limited;

  const read = await readRequestJson(request, ROUTE, { maxBytes: POST_BODY_MAX_BYTES });
  if (!read.ok) return read.response;
  const rawBody = read.value;
  const parsed = DismissBatchBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join('.') ?? 'items';
    return apiErrorResponse(400, 'A list of slot, provider, account and failure code items is required.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: field === '' ? 'items' : field,
    });
  }

  const slotIds: string[] = [];
  for (const item of parsed.data.items) {
    const slotId = resolveSlotUuid(item.slotId);
    if (slotId === null) return apiErrorResponse(404, 'Slot not found.', { route: ROUTE });
    slotIds.push(slotId);
  }
  const distinctSlotIds = [...new Set(slotIds)];

  const supabase = createSupabaseServiceClient();
  const { data: slots, error: slotError } = await supabase
    .from('scheduled_posts')
    .select('id')
    .in('id', distinctSlotIds)
    .eq('user_id', auth.userId);
  if (slotError) {
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
      logMessage: 'dismiss batch slot lookup failed',
      cause: slotError,
      metadata: { user_id: auth.userId },
    });
  }
  const ownedIds = new Set(slots.map((slot) => slot.id));
  if (distinctSlotIds.some((slotId) => !ownedIds.has(slotId))) {
    return apiErrorResponse(404, 'Slot not found.', { route: ROUTE });
  }

  const rows = parsed.data.items.map((item, index) => ({
    user_id: auth.userId,
    slot_id: slotIds[index] as string,
    provider: item.provider,
    account_id: item.accountId,
    code: item.code,
  }));
  const { error } = await supabase
    .from('slot_attention_dismissals')
    .upsert(rows, { onConflict: 'user_id,slot_id,provider,account_id,code', ignoreDuplicates: true });
  if (error) {
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
      logMessage: 'dismiss batch failed',
      cause: error,
      metadata: { user_id: auth.userId },
    });
  }
  return NextResponse.json({ success: true });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
