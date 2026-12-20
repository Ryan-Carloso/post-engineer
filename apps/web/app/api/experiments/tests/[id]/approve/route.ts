import type { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, CALLER_RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ownerOnlyMessage } from '@/lib/owner-only-message';
import { decideTestRoute } from '@/lib/experiments/ab-decide-route';

const ROUTE = 'POST /api/experiments/tests/[id]/approve';

async function postHandler(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { auth, error } = await requireSupabaseSession(request);
  if (error) return error;
  const limited = await applyRateLimit(request, CALLER_RATE_LIMITS.experimentTestWrite.browser, auth.userId);
  if (limited) return limited;
  if (auth.isApiKey === true || auth.isOAuth === true) {
    return apiErrorResponse(403, ownerOnlyMessage('approve a test'), { route: ROUTE, code: ERROR_CODES.BROWSER_SESSION_REQUIRED });
  }
  return decideTestRoute(context, { route: ROUTE, approve: true, userId: auth.userId });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
