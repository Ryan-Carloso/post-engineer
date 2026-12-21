import type { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { checkExperimentClaim } from '@/lib/experiments/ab-claim';
import { loadUploadMediaConstraintFacts } from '@/lib/publisher/account-constraints';
import { PublishPlanError } from '@/lib/publisher/plan';
import { logger } from '@/lib/logger';
import type { PublishExistingRequest } from './schema';
import { publishExistingInputPlanFailure } from './plan-validation';

async function experimentClaimFailure(
  supabase: SupabaseClient,
  claim: { userId: string; personaId: string; assignmentId: string | undefined; accountIds: Readonly<Record<string, readonly string[] | undefined>> },
  route: string,
): Promise<NextResponse | null> {
  if (claim.assignmentId === undefined) return null;
  try {
    const checked = await checkExperimentClaim(supabase, { ...claim, assignmentId: claim.assignmentId });
    if (checked.ok) return null;
    return apiErrorResponse(checked.status, checked.message, { route, code: checked.code, field: 'experimentAssignmentId' });
  } catch (error) {
    logger.error('[publish-existing] experiment assignment check failed', error, { userId: claim.userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
}

export async function publishExistingPlanOrClaimFailure(
  supabase: SupabaseClient,
  plan: { input: PublishExistingRequest; userId: string; personaId: string; accountIds: Record<string, string[]> },
  route: string,
): Promise<NextResponse | null> {
  const { input, userId, personaId, accountIds } = plan;
  let uploadContentType: string | null = null;
  if (input.media.kind === 'upload') {
    try {
      const facts = await loadUploadMediaConstraintFacts(supabase, input.media.uploadId);
      uploadContentType = facts === null ? null : facts.contentType;
    } catch (error) {
      if (!(error instanceof PublishPlanError)) throw error;
      return apiErrorResponse(400, error.message, { route, code: ERROR_CODES.VALIDATION_FAILED, field: 'media' });
    }
  }
  const planFailure = publishExistingInputPlanFailure(input, userId, personaId, accountIds, route, uploadContentType);
  if (planFailure !== null) return planFailure;
  return experimentClaimFailure(supabase, { userId, personaId, assignmentId: input.experimentAssignmentId, accountIds }, route);
}
