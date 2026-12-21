import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { checkPersonaScope, personaValidationError } from '@/lib/persona-route-auth';
import { ListPersonaIdentityCardVersionsQuerySchema } from '@/lib/contracts/persona-identity-card';
import { firstIssue } from '@/lib/contracts/persona-memory';
import { IdentityCardHistoryError, listIdentityCardVersions } from '@/lib/persona-identity-card-history';

const ROUTE = 'GET /api/persona/identity-card/versions';

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error } = await requireSupabaseSession(request);
  if (error) return error;
  if (auth.isApiKey === true || auth.isOAuth === true) {
    return apiErrorResponse(403, 'Only the owner can read the identity card history.', { route: ROUTE, code: ERROR_CODES.BROWSER_SESSION_REQUIRED });
  }
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.personaIdentityCard), auth.userId);
  if (limited) return limited;
  const query = ListPersonaIdentityCardVersionsQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return personaValidationError(ROUTE, firstIssue(query.error, ''), 'personaId');
  const personaId = checkPersonaScope(auth.personaIds, query.data.personaId, ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  try {
    const versions = await listIdentityCardVersions(createSupabaseServiceClient(), auth.userId, personaId);
    if (versions === null) return apiErrorResponse(404, 'Persona not found.', { route: ROUTE, code: ERROR_CODES.PERSONA_NOT_FOUND, field: 'personaId' });
    return NextResponse.json({ success: true, versions });
  } catch (failure) {
    if (failure instanceof IdentityCardHistoryError) {
      return apiErrorResponse(500, 'Failed to load the identity card history.', { route: ROUTE, code: ERROR_CODES.INTERNAL_ERROR });
    }
    throw failure;
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
