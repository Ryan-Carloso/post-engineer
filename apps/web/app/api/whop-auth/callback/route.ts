import { NextResponse } from 'next/server';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { oauthPopupResponse } from '@/lib/oauth-utils';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireWebSession } from '@/lib/request-auth';
import { whopErrorResponse, whopService } from '@/lib/whop/whop-route';

const ROUTE = 'GET /api/whop-auth/callback';

async function getHandler(request: Request): Promise<NextResponse> {
  const session = await requireWebSession(request);
  if (session.error || !session.auth) return oauthPopupResponse('whop-oauth-error', { error: 'Authentication required.' });
  const auth = session.auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.whopCallback, auth.userId);
  if (limited) return limited;
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (code === null || state === null) {
    return oauthPopupResponse('whop-oauth-error', { error: 'Whop authorization could not be completed.' });
  }
  try {
    const connection = await whopService().completeConnect(code, state);
    if (connection.owner_id !== auth.userId) {
      return oauthPopupResponse('whop-oauth-error', { error: 'Whop authorization could not be completed.' });
    }
    return oauthPopupResponse('whop-oauth-success', { businessId: connection.business_id });
  } catch (error) {
    whopErrorResponse(error, ROUTE);
    return oauthPopupResponse('whop-oauth-error', { error: 'Whop authorization could not be completed.' });
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
