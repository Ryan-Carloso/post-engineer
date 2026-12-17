import { NextResponse } from 'next/server';
import { assertAccessActive } from '@/lib/access';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { CreateLiveBodySchema } from '@/lib/contracts/live';
import { liveCaller, liveOutcomeResponse, liveService, readLiveBody } from '@/lib/live-route';
import { personaRouteSession } from '@/lib/persona-route-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';

const ROUTE = 'POST /api/live';

async function postHandler(request: Request): Promise<NextResponse> {
  const auth = await personaRouteSession(request, ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.liveCreate, auth.userId);
  if (limited) return limited;
  const body = await readLiveBody(request, ROUTE, CreateLiveBodySchema);
  if (body instanceof NextResponse) return body;
  const blocked = await assertAccessActive(auth.userId, { route: ROUTE });
  if (blocked) return blocked;
  const outcome = await liveService().create(liveCaller(auth), body);
  return liveOutcomeResponse(ROUTE, outcome, 201);
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
