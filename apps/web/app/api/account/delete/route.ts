import { NextResponse } from 'next/server';
import { DeleteAccountBodySchema, sameEmail } from '@/lib/account-deletion/contract';
import { deleteAccount, type AccountDeletionResult } from '@/lib/account-deletion/delete-account';
import { readSignInClaims } from '@/lib/account-deletion/sign-in-claims';
import { apiErrorResponse } from '@/lib/api-error';
import { resolveReportingUserId, withApiErrorReporting } from '@/lib/api-error-reporting';
import { ERROR_CODES, errorMessage, formatErrorMessage } from '@/lib/error-codes';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireWebSession } from '@/lib/request-auth';
import { isSameOriginJsonRequest } from '@/lib/same-origin-request';
import { readRequestJson } from '@/lib/request-body';

export const maxDuration = 300;

const ROUTE = 'POST /api/account/delete';

function deletionResponse(result: AccountDeletionResult): NextResponse {
  switch (result.status) {
    case 'deleted':
      return NextResponse.json({ success: true, status: result.status });
    case 'in_progress':
      return NextResponse.json({ success: true, status: result.status }, { status: 202 });
    case 'publishing': {
      const code = ERROR_CODES.ACCOUNT_DELETE_PUBLISHING;
      return apiErrorResponse(409, errorMessage(code), { route: ROUTE, code });
    }
    case 'scheduled_on_networks': {
      const code = ERROR_CODES.ACCOUNT_DELETE_SCHEDULED_ON_NETWORKS;
      const { networks } = result;
      const message = formatErrorMessage(code, { networks: networks.join(', ') });
      return apiErrorResponse(409, message, { route: ROUTE, code, extra: { networks } });
    }
  }
}

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireWebSession(request, { confirmSession: true });
  if (authError || !auth) return authError;
  if (!isSameOriginJsonRequest(request)) {
    const code = ERROR_CODES.ORIGIN_NOT_ALLOWED;
    return apiErrorResponse(403, errorMessage(code), { route: ROUTE, code });
  }
  const limited = await applyRateLimit(request, RATE_LIMITS.accountDelete, auth.userId);
  if (limited) return limited;
  const read = await readRequestJson(request, ROUTE);
  if (!read.ok) return read.response;
  const body = DeleteAccountBodySchema.safeParse(read.value);
  const claims = await readSignInClaims(auth);
  if (!body.success || claims === null || !sameEmail(body.data.email, claims.email)) {
    return apiErrorResponse(400, 'email must be the email of this account, and leaveScheduledOnNetworks a boolean.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'email',
    });
  }
  if (!claims.signedInRecently) {
    const code = ERROR_CODES.RECENT_SIGN_IN_REQUIRED;
    return apiErrorResponse(403, errorMessage(code), { route: ROUTE, code });
  }
  try {
    const { leaveScheduledOnNetworks } = body.data;
    return deletionResponse(await deleteAccount(auth.userId, { leaveScheduledOnNetworks }));
  } catch (error) {
    const code = ERROR_CODES.ACCOUNT_DELETE_INCOMPLETE;
    return apiErrorResponse(500, errorMessage(code), { route: ROUTE, code, cause: error });
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
