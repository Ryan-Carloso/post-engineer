import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApprovalMode } from '@/lib/api-keys';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { getPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import type { PipelineAuth } from '@/lib/pipeline-caller';
import { pipelineCaller } from '@/lib/pipeline-caller';
import type { PipelineScope } from '@/lib/pipeline-contract';
import { missingScope } from '@/lib/pipeline-permissions';
import type { SocialProvider } from '@/lib/providers/registry';
import type { PipelineCaller } from '@/lib/pipeline-posts';

export type LegacyPublishGate =
  | { ok: true; approvalMode: ApprovalMode }
  | {
      ok: false;
      failure: {
        status: 400 | 403 | 404 | 500;
        error: string;
        code?: string;
        field?: string;
        personaId?: string;
        scope?: PipelineScope;
      };
    };

function noPermissionsFailure(): LegacyPublishGate {
  return { ok: false, failure: { status: 403, error: 'API key has no persona permissions.' } };
}

function missingScopeFailure(personaId: string, scope: PipelineScope): LegacyPublishGate {
  return {
    ok: false,
    failure: { status: 403, error: `Missing scope ${scope} for persona ${personaId}.`, code: 'missing_scope', personaId, scope },
  };
}

async function loadCaller(
  supabase: SupabaseClient,
  auth: PipelineAuth,
): Promise<PipelineCaller | Extract<LegacyPublishGate, { ok: false }>> {
  const caller = await pipelineCaller(supabase, auth);
  if (!caller.ok) {
    const status = caller.failure.status === 403 ? 403 : 500;
    return { ok: false, failure: { status, error: caller.failure.error } };
  }
  return caller.value;
}

export async function resolvePublishExistingGate(
  supabase: SupabaseClient,
  auth: PipelineAuth,
  personaId: string,
  mode: 'asap' | 'scheduled',
): Promise<LegacyPublishGate> {
  if (auth.isApiKey !== true) return { ok: true, approvalMode: 'yolo' };
  const loaded = await loadCaller(supabase, auth);
  if ('failure' in loaded) return loaded;
  const caller = loaded;
  if (caller.grants === 'all') return { ok: true, approvalMode: auth.approvalMode ?? 'yolo' };
  if (caller.grants.length === 0) return noPermissionsFailure();
  if (mode === 'scheduled') {
    if (missingScope(caller.grants, personaId, 'schedule')) return missingScopeFailure(personaId, 'schedule');
    const grant = caller.grants.find((item) => item.personaId === personaId);
    return { ok: true, approvalMode: grant?.requiresApproval === false ? 'yolo' : 'approval' };
  }
  const hasSchedule = !missingScope(caller.grants, personaId, 'schedule');
  const hasPublish = !missingScope(caller.grants, personaId, 'publish');
  if (!hasSchedule && !hasPublish) return missingScopeFailure(personaId, 'publish');
  const grant = caller.grants.find((item) => item.personaId === personaId);
  return { ok: true, approvalMode: grant?.requiresApproval === false ? 'yolo' : 'approval' };
}

export async function resolveDirectPublishGate(
  supabase: SupabaseClient,
  auth: PipelineAuth,
  personaId: string,
): Promise<LegacyPublishGate> {
  if (auth.isApiKey !== true) return { ok: true, approvalMode: 'yolo' };
  const loaded = await loadCaller(supabase, auth);
  if ('failure' in loaded) return loaded;
  const caller = loaded;
  if (caller.grants === 'all') return { ok: true, approvalMode: auth.approvalMode ?? 'yolo' };
  if (caller.grants.length === 0) return noPermissionsFailure();
  if (missingScope(caller.grants, personaId, 'publish')) return missingScopeFailure(personaId, 'publish');
  const grant = caller.grants.find((item) => item.personaId === personaId);
  return { ok: true, approvalMode: grant?.requiresApproval === false ? 'yolo' : 'approval' };
}

export async function validateDirectPersonaBinding(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  provider: SocialProvider,
  accountIds: readonly string[],
): Promise<Extract<LegacyPublishGate, { ok: false }> | null> {
  let bound;
  try {
    bound = await getPersonaDefaultAccounts(supabase, personaId, userId);
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === ERROR_CODES.PERSONA_NOT_FOUND) {
      return {
        ok: false,
        failure: {
          status: 404,
          error: formatErrorMessage(ERROR_CODES.PERSONA_NOT_FOUND),
          code: ERROR_CODES.PERSONA_NOT_FOUND,
          field: 'personaId',
        },
      };
    }
    return { ok: false, failure: { status: 500, error: formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), code: ERROR_CODES.INTERNAL_ERROR } };
  }
  if (accountIds.length === 0 || accountIds.some((accountId) => !bound[provider].includes(accountId))) {
    return {
      ok: false,
      failure: {
        status: 400,
        error: formatErrorMessage(ERROR_CODES.ACCOUNT_NOT_BOUND_TO_PERSONA, { provider }),
        code: ERROR_CODES.ACCOUNT_NOT_BOUND_TO_PERSONA,
        field: 'personaId',
      },
    };
  }
  return null;
}
