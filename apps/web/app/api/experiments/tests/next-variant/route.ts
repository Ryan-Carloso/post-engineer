import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { NextVariantBodySchema } from '@/lib/contracts/experiment-tests';
import { checkPersonaScope, personaRouteSession } from '@/lib/persona-route-auth';
import { readJsonObject } from '@/lib/persona-memory-body';
import { assignNextVariant } from '@/lib/experiments/ab-tests-store';
import { testFailed, testInvalid } from '@/lib/experiments/ab-route-errors';

const ROUTE = 'POST /api/experiments/tests/next-variant';

async function postHandler(request: Request): Promise<NextResponse> {
  const auth = await personaRouteSession(request, ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.experimentTestWrite), auth.userId);
  if (limited) return limited;
  const raw = await readJsonObject(request, ROUTE);
  if (raw instanceof NextResponse) return raw;
  const body = NextVariantBodySchema.safeParse(raw);
  if (!body.success) return testInvalid(ROUTE, body.error, 'body');
  const personaId = checkPersonaScope(auth.personaIds, body.data.personaId, ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  try {
    const assignment = await assignNextVariant(createSupabaseServiceClient(), auth.userId, personaId, body.data.accountId);
    return NextResponse.json({ success: true, assignment });
  } catch (error) {
    return testFailed(ROUTE, 'Failed to assign the next variant.', error);
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
