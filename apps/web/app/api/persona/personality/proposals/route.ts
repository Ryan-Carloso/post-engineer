import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ProposePersonaPersonalityBodySchema } from '@/lib/contracts/persona-personality';
import { firstIssue } from '@/lib/contracts/persona-memory';
import { checkPersonaScope, personaNotFound, personaRouteSession, personaValidationError } from '@/lib/persona-route-auth';
import { readJsonObject } from '@/lib/persona-memory-body';
import { ownerOnlyMessage } from '@/lib/owner-only-message';
import { requireSupabaseSession } from '@/lib/request-auth';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { listProposalViews, proposePersonalityChange, type ProposeResult } from '@/lib/persona-personality-proposals';
import { proposalFailed, proposalTestUsed } from '@/lib/persona-personality-proposal-responses';
import { ListPersonaPersonalityProposalsQuerySchema } from '@/lib/contracts/persona-personality';

const GET_ROUTE = 'GET /api/persona/personality/proposals';
const POST_ROUTE = 'POST /api/persona/personality/proposals';
const BODY_MAX_BYTES = 80 * 1024;

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error } = await requireSupabaseSession(request);
  if (error) return error;
  const limited = await applyRateLimit(request, CALLER_RATE_LIMITS.personaPersonality.browser, auth.userId);
  if (limited) return limited;
  if (auth.isApiKey === true || auth.isOAuth === true) {
    return apiErrorResponse(403, ownerOnlyMessage('review personality proposals'), { route: GET_ROUTE, code: ERROR_CODES.BROWSER_SESSION_REQUIRED });
  }
  const query = ListPersonaPersonalityProposalsQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return personaValidationError(GET_ROUTE, firstIssue(query.error, ''), 'personaId');
  try {
    const proposals = await listProposalViews(createSupabaseServiceClient(), auth.userId, query.data.personaId);
    if (proposals === null) return personaNotFound(GET_ROUTE);
    return NextResponse.json({ success: true, proposals });
  } catch (failure) {
    return proposalFailed(GET_ROUTE, 'Failed to load the personality proposals.', failure);
  }
}

function proposeRefusal(result: Exclude<ProposeResult, { kind: 'proposed' }>): NextResponse {
  if (result.kind === 'persona_not_found') return personaNotFound(POST_ROUTE);
  if (result.kind === 'test_used') return proposalTestUsed(POST_ROUTE);
  return personaValidationError(POST_ROUTE, result.message, result.field);
}

async function postHandler(request: Request): Promise<NextResponse> {
  const auth = await personaRouteSession(request, POST_ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.personaPersonalityProposal), auth.userId);
  if (limited) return limited;
  const raw = await readJsonObject(request, POST_ROUTE, BODY_MAX_BYTES);
  if (raw instanceof NextResponse) return raw;
  const body = ProposePersonaPersonalityBodySchema.safeParse(raw);
  if (!body.success) return personaValidationError(POST_ROUTE, firstIssue(body.error, ''), 'body');
  const personaId = checkPersonaScope(auth.personaIds, body.data.personaId, POST_ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  try {
    const result = await proposePersonalityChange(createSupabaseServiceClient(), auth.userId, body.data);
    if (result.kind !== 'proposed') return proposeRefusal(result);
    return NextResponse.json({ success: true, proposal: result.proposal }, { status: 201 });
  } catch (error) {
    return proposalFailed(POST_ROUTE, 'Failed to save the personality proposal.', error);
  }
}

export const GET = withApiErrorReporting(GET_ROUTE, getHandler, { getUserId: resolveReportingUserId });
export const POST = withApiErrorReporting(POST_ROUTE, postHandler, { getUserId: resolveReportingUserId });
