import 'server-only';

import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { isUuid } from '@/lib/schedule-slot-id';
import { logger } from '@/lib/logger';
import { personaValidationError } from '@/lib/persona-route-auth';
import { approveProposal, rejectProposal, type DecideResult } from '@/lib/persona-personality-proposals';

export function proposalFailed(route: string, message: string, cause: unknown): NextResponse {
  logger.error('[persona-personality-proposals] request failed', cause, { route });
  return apiErrorResponse(500, message, { route, code: ERROR_CODES.INTERNAL_ERROR });
}

export function proposalTestUsed(route: string): NextResponse {
  return apiErrorResponse(409, errorMessage(ERROR_CODES.PERSONA_PERSONALITY_PROPOSAL_TEST_USED), {
    route,
    code: ERROR_CODES.PERSONA_PERSONALITY_PROPOSAL_TEST_USED,
    field: 'experimentId',
  });
}

function decideRefusal(route: string, result: Exclude<DecideResult, { kind: 'decided' }>): NextResponse {
  if (result.kind === 'invalid') return personaValidationError(route, result.message, 'markdown');
  if (result.kind === 'not_found') {
    return apiErrorResponse(404, errorMessage(ERROR_CODES.PERSONA_PERSONALITY_PROPOSAL_NOT_FOUND), {
      route,
      code: ERROR_CODES.PERSONA_PERSONALITY_PROPOSAL_NOT_FOUND,
      field: 'id',
    });
  }
  const code = result.kind === 'already_decided' ? ERROR_CODES.PERSONA_PERSONALITY_PROPOSAL_DECIDED : ERROR_CODES.PERSONA_PERSONALITY_CHANGED;
  return apiErrorResponse(409, errorMessage(code), { route, code, field: 'id' });
}

export async function decideProposalRoute(
  context: { params: Promise<{ id: string }> },
  decision: { route: string; approve: boolean; userId: string },
): Promise<NextResponse> {
  const { id } = await context.params;
  if (!isUuid(id)) return personaValidationError(decision.route, 'id must be a UUID.', 'id');
  try {
    const supabase = createSupabaseServiceClient();
    const result = decision.approve
      ? await approveProposal(supabase, decision.userId, id)
      : await rejectProposal(supabase, decision.userId, id);
    if (result.kind !== 'decided') return decideRefusal(decision.route, result);
    return NextResponse.json({ success: true, proposal: result.proposal });
  } catch (error) {
    return proposalFailed(decision.route, decision.approve ? 'Failed to approve the proposal.' : 'Failed to reject the proposal.', error);
  }
}
