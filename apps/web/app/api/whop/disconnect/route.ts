import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { parseWhopBody, personaIdSchema, whopErrorResponse, whopService, whopWebSession } from '@/lib/whop/whop-route';

const ROUTE = 'POST /api/whop/disconnect';
const BodySchema = z.object({ personaId: personaIdSchema }).strict();

async function postHandler(request: Request): Promise<NextResponse> {
  const auth = await whopWebSession(request, ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.whopDisconnect, auth.userId);
  if (limited) return limited;
  const body = await parseWhopBody(request, BodySchema, ROUTE);
  if (body instanceof NextResponse) return body;
  try {
    await whopService.disconnect(auth.userId, body.personaId);
    return NextResponse.json({ success: true });
  } catch (error) {
    return whopErrorResponse(error, ROUTE);
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
