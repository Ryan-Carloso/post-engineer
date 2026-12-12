import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { personaScopeOf } from '@/lib/post-detail';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { isWakeupDispatch } from '@/lib/dispatch/config';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { loadOwnedSlot, type SlotRouteContext } from '../owned-slot';
import { openSlotRequest } from '../slot-session';

const ROUTE = 'POST /api/schedule/slots/[slotId]/dispatch';
const ALARMED_STATUSES: readonly string[] = ['ready', 'publishing'];

function noWakeup(status: string): NextResponse {
  return apiErrorResponse(409, `A slot with status "${status}" has no wake-up to set.`, {
    route: ROUTE,
    metadata: { status },
  });
}

async function postHandler(request: Request, context: SlotRouteContext): Promise<NextResponse> {
  const opened = await openSlotRequest(request, context, RATE_LIMITS.slotWrite, ROUTE);
  if ('error' in opened) return opened.error;
  const { auth, supabase, slotId } = opened;

  if (!isWakeupDispatch()) {
    return apiErrorResponse(409, 'Wake-up dispatch is off: the internal scheduler publishes this post.', {
      route: ROUTE,
      metadata: { publishDispatch: 'interval' },
    });
  }

  const owned = await loadOwnedSlot(supabase, slotId, auth.userId, personaScopeOf(auth));
  if ('error' in owned) return owned.error;
  if (!ALARMED_STATUSES.includes(owned.slot.status)) return noWakeup(owned.slot.status);

  const result = await syncSlotDispatch(slotId);
  if (result === 'scheduled') return NextResponse.json({ success: true, scheduled: true });
  if (result === 'cancelled') {
    return apiErrorResponse(409, 'This post has no wake-up time to set.', { route: ROUTE, metadata: { result } });
  }
  return apiErrorResponse(502, errorMessage(ERROR_CODES.INTERNAL_ERROR), {
    route: ROUTE,
    code: ERROR_CODES.INTERNAL_ERROR,
  });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
