import 'server-only';

import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { isUuid } from '@/lib/schedule-slot-id';
import { logger } from '@/lib/logger';
import { personaValidationError } from '@/lib/persona-route-auth';
import { ownerSession } from '@/lib/owner-session-route';
import { approveProposal, rejectProposal, type DecideResult } from '@/lib/persona-bible-proposals';

export function proposalFailed(route: string, message: string, cause: unknown): NextResponse {
  logger.error('[persona-bible-proposals] request failed', cause, { route });
  return apiErrorResponse(500, message, { route, code: ERROR_CODES.INTERNAL_ERROR });
}

export function proposalTestUsed(route: string): NextResponse {
  return apiErrorResponse(409, errorMessage(ERROR_CODES.PERSONA_BIBLE_PROPOSAL_TEST_USED), {
    route,
    code: ERROR_CODES.PERSONA_BIBLE_PROPOSAL_TEST_USED,
    field: 'experimentId',
  });
}

function decideRefusal(route: string, result: Exclude<DecideResult, { kind: 'decided' }>): NextResponse {
  if (result.kind === 'invalid') return personaValidationError(route, result.message, 'changes');
  if (result.kind === 'not_found') {
    return apiErrorResponse(404, errorMessage(ERROR_CODES.PERSONA_BIBLE_PROPOSAL_NOT_FOUND), {
      route,
      code: ERROR_CODES.PERSONA_BIBLE_PROPOSAL_NOT_FOUND,
      field: 'id',
    });
  }
  const code = result.kind === 'already_decided' ? ERROR_CODES.PERSONA_BIBLE_PROPOSAL_DECIDED : ERROR_CODES.PERSONA_BIBLE_CHANGED;
  return apiErrorResponse(409, errorMessage(code), { route, code, field: 'id' });
}

export async function decideProposalRoute(
  request: Request,
  context: { params: Promise<{ id: string }> },
  route: string,
  approve: boolean,
): Promise<NextResponse> {
  const session = await ownerSession(request, route, RATE_LIMITS.personaWrite, approve ? 'approve a bible proposal' : 'reject a bible proposal');
  if (session instanceof NextResponse) return session;
  const { id } = await context.params;
  if (!isUuid(id)) return personaValidationError(route, 'id must be a UUID.', 'id');
  let result: DecideResult;
  try {
    const supabase = createSupabaseServiceClient();
    result = approve ? await approveProposal(supabase, session.userId, id) : await rejectProposal(supabase, session.userId, id);
  } catch (error) {
    return proposalFailed(route, approve ? 'Failed to approve the proposal.' : 'Failed to reject the proposal.', error);
  }
  if (result.kind !== 'decided') return decideRefusal(route, result);
  return NextResponse.json({ success: true, proposal: result.proposal });
}
