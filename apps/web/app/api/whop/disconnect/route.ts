import { NextResponse } from 'next/server';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireWebSession } from '@/lib/request-auth';
import { parseWhopBody, whopErrorResponse, whopService } from '@/lib/whop/whop-route';
import { DisconnectBodySchema } from '@/lib/whop/whop-schemas';

const ROUTE = 'POST /api/whop/disconnect';

async function postHandler(request: Request): Promise<NextResponse> {
  const session = await requireWebSession(request);
  if (session.error || !session.auth) return session.error ?? NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 });
  const auth = session.auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.whopDisconnect, auth.userId);
  if (limited) return limited;
  const body = await parseWhopBody(request, DisconnectBodySchema, ROUTE);
  if (body instanceof NextResponse) return body;
  try {
    await whopService().disconnect(auth.userId, body.personaId);
    return NextResponse.json({ success: true });
  } catch (error) {
    return whopErrorResponse(error, ROUTE);
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
