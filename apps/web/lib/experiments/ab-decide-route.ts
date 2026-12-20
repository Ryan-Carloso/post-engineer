import 'server-only';

import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { isUuid } from '@/lib/schedule-slot-id';
import { personaValidationError } from '@/lib/persona-route-auth';
import { decideTest, type DecideOutcome } from './ab-tests-store';
import { testFailed, testNotFound } from './ab-route-errors';

export async function decideTestRoute(
  context: { params: Promise<{ id: string }> },
  decision: { route: string; approve: boolean; userId: string },
): Promise<NextResponse> {
  const { route, approve, userId } = decision;
  const { id } = await context.params;
  if (!isUuid(id)) return personaValidationError(route, 'id must be a UUID.', 'id');
  let outcome: DecideOutcome;
  try {
    outcome = await decideTest(createSupabaseServiceClient(), userId, id, approve);
  } catch (error) {
    return testFailed(route, approve ? 'Failed to approve the test.' : 'Failed to reject the test.', error);
  }
  if (outcome.kind === 'not_found') return testNotFound(route);
  if (outcome.kind === 'not_awaiting') {
    return apiErrorResponse(409, errorMessage(ERROR_CODES.EXPERIMENT_NOT_AWAITING_OWNER), {
      route,
      code: ERROR_CODES.EXPERIMENT_NOT_AWAITING_OWNER,
      field: 'id',
    });
  }
  return NextResponse.json({ success: true, test: outcome.test });
}
