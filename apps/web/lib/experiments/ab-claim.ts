import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { EXPERIMENT_PROVIDER } from '@/lib/contracts/experiment-tests';
import { ERROR_CODES, errorMessage, type ErrorCode } from '@/lib/error-codes';

export const EXPERIMENT_ASSIGNMENT_POST_KEY = 'scheduled_posts_experiment_assignment_id_key';

export interface ExperimentClaimInput {
  userId: string;
  personaId: string;
  assignmentId: string;
  accountIds: Readonly<Record<string, readonly string[] | undefined>>;
}

export type ExperimentClaimCheck = { ok: true } | { ok: false; status: 400 | 404 | 409; code: ErrorCode; message: string };

const ClaimRowSchema = z.object({
  id: z.string().min(1),
  experiments: z.object({
    persona_id: z.string().min(1),
    provider: z.string().min(1),
    account_id: z.string().min(1),
    status: z.string().min(1),
  }),
});

function refused(status: 400 | 404 | 409, code: ErrorCode, message: string): ExperimentClaimCheck {
  return { ok: false, status, code, message };
}

export async function checkExperimentClaim(supabase: SupabaseClient, input: ExperimentClaimInput): Promise<ExperimentClaimCheck> {
  const assignment = await supabase
    .from('experiment_assignments')
    .select('id, experiments!inner(persona_id, provider, account_id, status)')
    .eq('id', input.assignmentId)
    .eq('user_id', input.userId)
    .maybeSingle();
  if (assignment.error) throw new Error(`experiment assignment read failed: ${assignment.error.message}`);
  const notFound = errorMessage(ERROR_CODES.EXPERIMENT_ASSIGNMENT_NOT_FOUND);
  if (assignment.data === null) return refused(404, ERROR_CODES.EXPERIMENT_ASSIGNMENT_NOT_FOUND, notFound);
  const row = ClaimRowSchema.safeParse(assignment.data);
  if (!row.success) throw new Error(`experiment assignment returned an unexpected shape: ${z.prettifyError(row.error)}`);
  const test = row.data.experiments;
  if (test.persona_id !== input.personaId) return refused(404, ERROR_CODES.EXPERIMENT_ASSIGNMENT_NOT_FOUND, notFound);
  if (test.status !== 'running') {
    return refused(
      409,
      ERROR_CODES.EXPERIMENT_ENDED,
      `${errorMessage(ERROR_CODES.EXPERIMENT_ENDED)} Publish without experimentAssignmentId, or ask experiments_write (action: next_variant) again.`,
    );
  }
  const targets = input.accountIds[EXPERIMENT_PROVIDER];
  if (test.provider !== EXPERIMENT_PROVIDER || targets === undefined || !targets.includes(test.account_id)) {
    return refused(
      400,
      ERROR_CODES.VALIDATION_FAILED,
      `experimentAssignmentId belongs to the test of ${EXPERIMENT_PROVIDER} account ${test.account_id}: publish to that account or leave the assignment out.`,
    );
  }
  const used = await supabase
    .from('scheduled_posts')
    .select('id')
    .eq('user_id', input.userId)
    .eq('experiment_assignment_id', input.assignmentId)
    .limit(1);
  if (used.error) throw new Error(`experiment assignment use read failed: ${used.error.message}`);
  if (Array.isArray(used.data) && used.data.length > 0) {
    return refused(409, ERROR_CODES.EXPERIMENT_ASSIGNMENT_USED, errorMessage(ERROR_CODES.EXPERIMENT_ASSIGNMENT_USED));
  }
  return { ok: true };
}
