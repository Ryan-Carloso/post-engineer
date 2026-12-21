import type { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ownerOnlyMessage } from '@/lib/owner-only-message';
import { decideProposalRoute } from '@/lib/persona-personality-proposal-responses';

const ROUTE = 'POST /api/persona/personality/proposals/[id]/approve';

async function postHandler(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { auth, error } = await requireSupabaseSession(request);
  if (error) return error;
  const limited = await applyRateLimit(request, RATE_LIMITS.personaWrite, auth.userId);
  if (limited) return limited;
  if (auth.isApiKey === true || auth.isOAuth === true) {
    return apiErrorResponse(403, ownerOnlyMessage('approve a personality proposal'), { route: ROUTE, code: ERROR_CODES.BROWSER_SESSION_REQUIRED });
  }
  return decideProposalRoute(context, { route: ROUTE, approve: true, userId: auth.userId });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
