import { NextResponse } from 'next/server';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { whopErrorResponse, whopService, whopWebSession } from '@/lib/whop/whop-route';

const ROUTE = 'GET /api/whop/callback';

async function getHandler(request: Request): Promise<NextResponse> {
  const auth = await whopWebSession(request, ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.whopCallback, auth.userId);
  if (limited) return limited;
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? url.origin).replace(/\/$/, '');
  if (code === null || state === null) {
    return NextResponse.redirect(`${appUrl}/persona?whop=error`);
  }
  try {
    const connection = await whopService.completeConnect(code, state);
    if (connection.owner_id !== auth.userId) {
      return NextResponse.redirect(`${appUrl}/persona?whop=error`);
    }
    return NextResponse.redirect(`${appUrl}/persona?whop=connected`);
  } catch (error) {
    whopErrorResponse(error, ROUTE);
    return NextResponse.redirect(`${appUrl}/persona?whop=error`);
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
