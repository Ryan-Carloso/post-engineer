import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { isPersonaAllowed } from '@/lib/api-keys';
import { isUuid } from '@/lib/schedule-slot-id';
import { isMachineCaller, personaRouteSession, personaValidationError } from '@/lib/persona-route-auth';
import { loadTest, stopTest, type StopOutcome } from '@/lib/experiments/ab-tests-store';
import { testFailed, testNotFound } from '@/lib/experiments/ab-route-errors';

const ROUTE = 'POST /api/experiments/tests/[id]/stop';

async function postHandler(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await personaRouteSession(request, ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.experimentTestWrite), auth.userId);
  if (limited) return limited;
  const { id } = await context.params;
  if (!isUuid(id)) return personaValidationError(ROUTE, 'id must be a UUID.', 'id');
  const supabase = createSupabaseServiceClient();
  let outcome: StopOutcome;
  try {
    const test = await loadTest(supabase, auth.userId, id);
    if (test === null || !isPersonaAllowed(auth.personaIds, test.personaId)) return testNotFound(ROUTE);
    outcome = await stopTest(supabase, auth.userId, id, isMachineCaller(auth) ? 'agent' : 'owner');
  } catch (error) {
    return testFailed(ROUTE, 'Failed to stop the test.', error);
  }
  if (outcome.kind === 'not_found') return testNotFound(ROUTE);
  if (outcome.kind === 'ended') {
    return apiErrorResponse(409, errorMessage(ERROR_CODES.EXPERIMENT_ENDED), { route: ROUTE, code: ERROR_CODES.EXPERIMENT_ENDED, field: 'id' });
  }
  if (outcome.kind === 'owner_only') {
    return apiErrorResponse(403, errorMessage(ERROR_CODES.REAL_PERSON_OWNER_ONLY), { route: ROUTE, code: ERROR_CODES.REAL_PERSON_OWNER_ONLY, field: 'id' });
  }
  return NextResponse.json({ success: true, test: outcome.test });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
