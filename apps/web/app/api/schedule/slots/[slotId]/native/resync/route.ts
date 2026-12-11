import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { personaScopeOf } from '@/lib/post-detail';
import { resolveSlotUuid } from '@/lib/schedule-slot-id';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { resyncNativeOnSlot } from '@/lib/native/sync-actions';
import { NATIVE_PROVIDERS } from '@/lib/contracts/providers';
import { loadOwnedSlot, type SlotRouteContext } from '../../owned-slot';

const ROUTE = 'POST /api/schedule/slots/[slotId]/native/resync';

const ResyncBodySchema = z.object({
  provider: z.enum(NATIVE_PROVIDERS),
  accountId: z.string().trim().min(1).max(200),
});

async function readBody(request: Request): Promise<z.infer<typeof ResyncBodySchema> | NextResponse> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return apiErrorResponse(400, 'Request body must be valid JSON.', { route: ROUTE });
  }
  const parsed = ResyncBodySchema.safeParse(raw);
  if (!parsed.success) {
    return apiErrorResponse(400, 'provider and accountId are required.', { route: ROUTE, field: 'accountId' });
  }
  return parsed.data;
}

async function postHandler(request: Request, context: SlotRouteContext): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.slotWrite, auth.userId);
  if (limited) return limited;
  const slotId = resolveSlotUuid((await context.params).slotId);
  if (slotId === null) return apiErrorResponse(404, 'Slot not found.', { route: ROUTE });
  const body = await readBody(request);
  if (body instanceof NextResponse) return body;

  const supabase =
    auth.isApiKey === true || auth.isOAuth === true
      ? createSupabaseServiceClient()
      : await createSupabaseServerClient();
  const owned = await loadOwnedSlot(supabase, slotId, auth.userId, personaScopeOf(auth));
  if ('error' in owned) return owned.error;

  const refusal = await resyncNativeOnSlot(ROUTE, slotId, auth.userId, body);
  if (refusal !== null) return refusal;
  return NextResponse.json({ success: true });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
