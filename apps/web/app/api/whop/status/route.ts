import { NextResponse } from 'next/server';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { personaIdSchema, scopedPersona, whopCaller, whopErrorResponse, whopService } from '@/lib/whop/whop-route';

const ROUTE = 'GET /api/whop/status';

async function getHandler(request: Request): Promise<NextResponse> {
  const auth = await whopCaller(request, ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.whopStatus, auth.userId);
  if (limited) return limited;
  const parsed = personaIdSchema.safeParse(new URL(request.url).searchParams.get('personaId'));
  if (!parsed.success) return NextResponse.json({ success: false, error: 'personaId is required.' }, { status: 400 });
  const personaId = scopedPersona(auth, parsed.data, ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  try {
    return NextResponse.json({ success: true, ...(await whopService().status(auth.userId, personaId)) });
  } catch (error) {
    return whopErrorResponse(error, ROUTE);
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
