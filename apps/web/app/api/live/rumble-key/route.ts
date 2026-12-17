import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { SetRumbleLiveKeyBodySchema } from '@/lib/contracts/live';
import { ERROR_CODES } from '@/lib/error-codes';
import { liveCaller, liveOutcomeResponse, liveService, readLiveBody } from '@/lib/live-route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';

const ROUTE = 'PUT /api/live/rumble-key';

async function putHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.liveRumbleKey, auth.userId);
  if (limited) return limited;
  if (auth.isApiKey === true) {
    return apiErrorResponse(403, 'Save the Rumble static stream key on the site, not through an API key.', {
      route: ROUTE,
      code: ERROR_CODES.BROWSER_SESSION_REQUIRED,
    });
  }
  if (auth.isOAuth === true) {
    return apiErrorResponse(403, 'Save the Rumble static stream key on the site, not through an OAuth app.', {
      route: ROUTE,
      code: ERROR_CODES.BROWSER_SESSION_REQUIRED,
    });
  }
  const body = await readLiveBody(request, ROUTE, SetRumbleLiveKeyBodySchema);
  if (body instanceof NextResponse) return body;
  const outcome = await liveService().setRumbleKey(liveCaller(auth), body);
  return liveOutcomeResponse(ROUTE, outcome);
}

export const PUT = withApiErrorReporting(ROUTE, putHandler, { getUserId: resolveReportingUserId });
