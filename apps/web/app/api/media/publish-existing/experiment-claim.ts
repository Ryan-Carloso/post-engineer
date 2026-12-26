import type { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { checkExperimentClaim } from '@/lib/experiments/ab-claim';
import { logger } from '@/lib/logger';
import type { PublishExistingRequest } from './schema';
import { publishExistingInputPlanFailureWithAccounts } from './plan-validation';
import { loadUploadMediaConstraintFactsResult } from '@/lib/publisher/account-constraints';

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
    logger.error('[publish-existing] experiment assignment check failed', error, { user_id: claim.userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
}

export async function publishExistingPlanOrClaimFailure(
  supabase: SupabaseClient,
  plan: {
    input: PublishExistingRequest;
    userId: string;
    personaId: string;
    accountIds: Record<string, string[]>;
  },
  route: string,
): Promise<NextResponse | null> {
  const { input, userId, personaId, accountIds } = plan;
  let uploadFacts: { contentType: string; sizeBytes: number } | null = null;
  if (input.media.kind === 'upload') {
    const loaded = await loadUploadMediaConstraintFactsResult(supabase, userId, input.media.uploadId);
    if (loaded.status === 'missing') {
      return apiErrorResponse(404, 'Video upload not found.', { route, code: 'VIDEO_UPLOAD_NOT_FOUND', field: 'media' });
    }
    if (loaded.status === 'unsupported') {
      return apiErrorResponse(400, 'The upload has no usable content type. Upload the media again.', {
        route,
        code: ERROR_CODES.VALIDATION_FAILED,
        field: 'media',
      });
    }
    uploadFacts = loaded.facts;
  }
  const planFailure = await publishExistingInputPlanFailureWithAccounts(supabase, input, userId, personaId, accountIds, route, uploadFacts);
  if (planFailure !== null) return planFailure;
  return experimentClaimFailure(supabase, { userId, personaId, assignmentId: input.experimentAssignmentId, accountIds }, route);
}
