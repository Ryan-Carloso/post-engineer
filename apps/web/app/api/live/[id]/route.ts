import { NextResponse } from 'next/server';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { liveCaller, liveOutcomeResponse, liveService, liveSessionId } from '@/lib/live-route';
import { personaRouteSession } from '@/lib/persona-route-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';

const ROUTE = 'GET /api/live/[id]';

async function getHandler(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const auth = await personaRouteSession(request, ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.liveRead, auth.userId);
  if (limited) return limited;
  const id = liveSessionId((await context.params).id, ROUTE);
  if (id instanceof NextResponse) return id;
  const outcome = await liveService().get(liveCaller(auth), id);
  return liveOutcomeResponse(ROUTE, outcome);
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
