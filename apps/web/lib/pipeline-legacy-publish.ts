import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApprovalMode } from '@/lib/api-keys';
import { getPersonaDefaultAccountsForPersonas } from '@/lib/persona-publishing-accounts';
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
        status: 403 | 500;
        error: string;
        code?: 'missing_scope';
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
  personaId: string | null,
  mode: 'asap' | 'scheduled',
): Promise<LegacyPublishGate> {
  if (auth.isApiKey !== true) return { ok: true, approvalMode: 'yolo' };
  const loaded = await loadCaller(supabase, auth);
  if ('failure' in loaded) return loaded;
  const caller = loaded;
  if (caller.grants === 'all') return { ok: true, approvalMode: auth.approvalMode ?? 'yolo' };
  if (caller.grants.length === 0) return noPermissionsFailure();
  if (personaId === null) return { ok: true, approvalMode: auth.approvalMode ?? 'yolo' };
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
  provider: SocialProvider,
  accountIds: readonly string[],
): Promise<LegacyPublishGate> {
  if (auth.isApiKey !== true) return { ok: true, approvalMode: 'yolo' };
  const loaded = await loadCaller(supabase, auth);
  if ('failure' in loaded) return loaded;
  const caller = loaded;
  if (caller.grants === 'all') return { ok: true, approvalMode: auth.approvalMode ?? 'yolo' };
  if (caller.grants.length === 0) return noPermissionsFailure();
  let accounts: Awaited<ReturnType<typeof getPersonaDefaultAccountsForPersonas>>;
  try {
    accounts = await getPersonaDefaultAccountsForPersonas(
      supabase,
      caller.grants.map((grant) => grant.personaId),
    );
  } catch {
    return { ok: false, failure: { status: 500, error: 'Failed to read persona permissions.' } };
  }
  const owners = caller.grants.filter((grant) => {
    const defaults = accounts.get(grant.personaId);
    return defaults !== undefined && accountIds.some((accountId) => defaults[provider].includes(accountId));
  });
  if (owners.length === 0) return { ok: true, approvalMode: auth.approvalMode ?? 'yolo' };
  for (const owner of owners) {
    if (missingScope(caller.grants, owner.personaId, 'publish')) return missingScopeFailure(owner.personaId, 'publish');
  }
  return { ok: true, approvalMode: owners.some((owner) => owner.requiresApproval) ? 'approval' : 'yolo' };
}
