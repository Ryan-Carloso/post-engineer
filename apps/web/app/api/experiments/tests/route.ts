import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ListExperimentsQuerySchema, QueueExperimentBodySchema } from '@/lib/contracts/experiment-tests';
import type { SupabaseClient } from '@supabase/supabase-js';
import { checkPersonaScope, isMachineCaller, personaNotFound, personaRouteSession, type PersonaRouteAuth } from '@/lib/persona-route-auth';
import type { ExperimentTest } from '@/lib/contracts/experiment-tests';
import { readJsonObject } from '@/lib/persona-memory-body';
import { decideTest, listPersonaTests, queueTest, type QueueOutcome } from '@/lib/experiments/ab-tests-store';
import { accountNotBound, testFailed, testInvalid } from '@/lib/experiments/ab-route-errors';

const GET_ROUTE = 'GET /api/experiments/tests';
const POST_ROUTE = 'POST /api/experiments/tests';

async function getHandler(request: Request): Promise<NextResponse> {
  const auth = await personaRouteSession(request, GET_ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.experimentTests), auth.userId);
  if (limited) return limited;
  const query = ListExperimentsQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return testInvalid(GET_ROUTE, query.error, '');
  const personaId = checkPersonaScope(auth.personaIds, query.data.personaId, GET_ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  try {
    const tests = await listPersonaTests(createSupabaseServiceClient(), auth.userId, personaId);
    return NextResponse.json({ success: true, tests });
  } catch (error) {
    return testFailed(GET_ROUTE, 'Failed to load the tests.', error);
  }
}

function queueRefusal(outcome: Exclude<QueueOutcome, { kind: 'queued' }>): NextResponse {
  if (outcome.kind === 'persona_not_found') return personaNotFound(POST_ROUTE);
  if (outcome.kind === 'account_not_bound') return accountNotBound(POST_ROUTE);
  return apiErrorResponse(409, errorMessage(ERROR_CODES.EXPERIMENT_QUEUE_FULL), { route: POST_ROUTE, code: ERROR_CODES.EXPERIMENT_QUEUE_FULL });
}

async function approveOwnerQueuedTest(supabase: SupabaseClient, auth: PersonaRouteAuth, test: ExperimentTest): Promise<ExperimentTest> {
  if (test.status !== 'awaiting_owner' || isMachineCaller(auth)) return test;
  const decided = await decideTest(supabase, auth.userId, test.id, true);
  if (decided.kind !== 'decided') throw new Error(`the owner's own test could not be approved: ${decided.kind}`);
  return decided.test;
}

async function postHandler(request: Request): Promise<NextResponse> {
  const auth = await personaRouteSession(request, POST_ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.experimentTestWrite), auth.userId);
  if (limited) return limited;
  const raw = await readJsonObject(request, POST_ROUTE);
  if (raw instanceof NextResponse) return raw;
  const body = QueueExperimentBodySchema.safeParse(raw);
  if (!body.success) return testInvalid(POST_ROUTE, body.error, 'body');
  const personaId = checkPersonaScope(auth.personaIds, body.data.personaId, POST_ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  const supabase = createSupabaseServiceClient();
  let outcome: QueueOutcome;
  let test: ExperimentTest;
  try {
    outcome = await queueTest(supabase, auth.userId, body.data);
    if (outcome.kind !== 'queued') return queueRefusal(outcome);
    test = await approveOwnerQueuedTest(supabase, auth, outcome.test);
  } catch (error) {
    return testFailed(POST_ROUTE, 'Failed to queue the test.', error);
  }
  return NextResponse.json({ success: true, test }, { status: 201 });
}

export const GET = withApiErrorReporting(GET_ROUTE, getHandler, { getUserId: resolveReportingUserId });
export const POST = withApiErrorReporting(POST_ROUTE, postHandler, { getUserId: resolveReportingUserId });
