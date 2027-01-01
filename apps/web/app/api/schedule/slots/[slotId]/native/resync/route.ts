import { NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorResponse } from '@/lib/api-error';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { resyncNativeOnSlot } from '@/lib/native/sync-actions';
import { NATIVE_PROVIDERS } from '@/lib/contracts/providers';
import { loadOwnedSlot, type SlotRouteContext } from '../../owned-slot';
import { openSlotRequest } from '../../slot-session';
import { readRequestJson } from '@/lib/request-body';

const ROUTE = 'POST /api/schedule/slots/[slotId]/native/resync';

const ResyncBodySchema = z.object({
  provider: z.enum(NATIVE_PROVIDERS),
  accountId: z.string().trim().min(1).max(200),
});

async function readBody(request: Request): Promise<z.infer<typeof ResyncBodySchema> | NextResponse> {
  const read = await readRequestJson(request, ROUTE, {
    malformed: () => apiErrorResponse(400, 'Request body must be valid JSON.', { route: ROUTE, field: 'body' }),
  });
  if (!read.ok) return read.response;
  const raw = read.value;
  const parsed = ResyncBodySchema.safeParse(raw);
  if (!parsed.success) {
    return apiErrorResponse(400, 'provider and accountId are required.', { route: ROUTE, field: 'accountId' });
  }
  return parsed.data;
}

async function postHandler(request: Request, context: SlotRouteContext): Promise<NextResponse> {
  const opened = await openSlotRequest(request, context, RATE_LIMITS.slotWrite, ROUTE);
  if ('error' in opened) return opened.error;
  const { auth, supabase, slotId } = opened;

  const body = await readBody(request);
  if (body instanceof NextResponse) return body;

  const owned = await loadOwnedSlot(supabase, slotId, auth.userId);
  if ('error' in owned) return owned.error;

  const refusal = await resyncNativeOnSlot(ROUTE, slotId, auth.userId, body);
  if (refusal !== null) return refusal;
  return NextResponse.json({ success: true });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
