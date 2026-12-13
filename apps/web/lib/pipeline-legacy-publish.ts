import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApprovalMode } from '@/lib/api-keys';
import { PIPELINE_DEFAULT_SLUG } from '@/lib/contracts/persona-pipeline';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { getPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import type { PipelineAuth } from '@/lib/pipeline-caller';
import { pipelineCaller } from '@/lib/pipeline-caller';
import type { SocialProvider } from '@/lib/providers/registry';

export type LegacyPublishGate =
  | { ok: true; approvalMode: ApprovalMode }
  | { ok: false; failure: { status: 400 | 403 | 404 | 500; error: string; code?: string; personaId?: string; field?: string } };

export function resolveLegacyPublishGate(auth: PipelineAuth, personaId?: string | null): LegacyPublishGate {
  if (auth.isApiKey !== true) return { ok: true, approvalMode: 'yolo' };
  const caller = pipelineCaller(auth);
  if (!caller.ok) {
    const status = caller.failure.status === 403 ? 403 : 500;
    return { ok: false, failure: { status, error: caller.failure.error } };
  }
  if (
    personaId !== null &&
    personaId !== undefined &&
    caller.value.personaIds !== null &&
    !caller.value.personaIds.includes(personaId)
  ) {
    return {
      ok: false,
      failure: {
        status: 403,
        error: 'This API key cannot access the selected persona.',
        code: 'PERSONA_SCOPE_DENIED',
        personaId,
      },
    };
  }
  if (caller.value.personaIds !== null && caller.value.personaIds.length === 0) {
    return {
      ok: false,
      failure: { status: 403, error: 'API key has no persona permissions.', code: 'PERSONA_SCOPE_DENIED' },
    };
  }
  return { ok: true, approvalMode: caller.value.approvalMode };
}

export async function resolveDirectPublishGate(
  supabase: SupabaseClient,
  auth: PipelineAuth,
  provider: SocialProvider,
  accountIds: readonly string[],
): Promise<LegacyPublishGate> {
  const gate = resolveLegacyPublishGate(auth);
  if (!gate.ok || auth.isApiKey !== true) return gate;
  if (auth.personaIds === null || auth.personaIds === undefined) return gate;
  if (auth.personaIds.length === 0) {
    return { ok: false, failure: { status: 403, error: 'API key has no persona permissions.' } };
  }
  if (accountIds.length === 0) return gate;
  const { data: personas, error: personasError } = await supabase
    .from('personas')
    .select('id')
    .eq('user_id', auth.userId);
  if (personasError) {
    return { ok: false, failure: { status: 500, error: 'Failed to read persona permissions.' } };
  }
  const ownedPersonaIds = (personas === null ? [] : personas)
    .map((row) => (row as { id: unknown }).id)
    .filter((id): id is string => typeof id === 'string');
  const { data: defaults, error: defaultsError } = await supabase
    .from('persona_default_accounts')
    .select('persona_id, provider_account_id')
    .in('persona_id', ownedPersonaIds)
    .eq('provider', provider)
    .in('provider_account_id', [...accountIds]);
  if (defaultsError) {
    return { ok: false, failure: { status: 500, error: 'Failed to read persona permissions.' } };
  }
  const scope = new Set(auth.personaIds);
  const outsideRow = (defaults === null ? [] : defaults).find((row) => {
    const personaId = (row as { persona_id: unknown }).persona_id;
    return typeof personaId === 'string' && !scope.has(personaId);
  });
  const outside = outsideRow !== undefined;
  if (outside) {
    return {
      ok: false,
      failure: {
        status: 403,
        error: 'API key is not scoped to the persona bound to this account.',
        code: 'PERSONA_SCOPE_DENIED',
        personaId: (outsideRow as { persona_id: string }).persona_id,
      },
    };
  }
  const boundAccountIds = new Set(
    (defaults === null ? [] : defaults)
      .filter((row) => scope.has((row as { persona_id: unknown }).persona_id as string))
      .map((row) => (row as { provider_account_id: unknown }).provider_account_id)
      .filter((id): id is string => typeof id === 'string'),
  );
  if (accountIds.some((accountId) => !boundAccountIds.has(accountId))) {
    return {
      ok: false,
      failure: {
        status: 403,
        error: 'API key is not scoped to the persona bound to this account.',
        code: 'PERSONA_SCOPE_DENIED',
      },
    };
  }
  return gate;
}

export async function resolvePublishExistingGate(
  supabase: SupabaseClient,
  auth: PipelineAuth,
  personaId: string | null,
  providers: readonly SocialProvider[],
  accounts: Record<string, string[] | undefined> | undefined,
): Promise<LegacyPublishGate> {
  const gate = resolveLegacyPublishGate(auth, personaId);
  if (!gate.ok) return gate;
  for (const provider of providers) {
    const accountIds = accounts === undefined ? undefined : accounts[provider];
    const accountGate = await resolveDirectPublishGate(
      supabase,
      auth,
      provider,
      accountIds === undefined ? [] : accountIds,
    );
    if (!accountGate.ok) return accountGate;
  }
  return gate;
}

export function gateFailureExtra(
  failure: Extract<LegacyPublishGate, { ok: false }>['failure'],
): { code?: string; personaId?: string } {
  const extra: { code?: string; personaId?: string } = {};
  if (failure.code !== undefined) extra.code = failure.code;
  if (failure.personaId !== undefined) extra.personaId = failure.personaId;
  return extra;
}

interface GraphRow {
  nodes: unknown;
  edges: unknown;
}

function reachesSchedule(gate: string, targets: Set<string>, bySource: Map<string, string[]>): boolean {
  const queue = [gate];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const current = queue.shift() as string;
    if (seen.has(current)) continue;
    seen.add(current);
    const nextSteps = bySource.get(current);
    if (nextSteps === undefined) continue;
    for (const next of nextSteps) {
      if (targets.has(next)) return true;
      queue.push(next);
    }
  }
  return false;
}

function hasGateBeforeSchedule(row: GraphRow): boolean {
  const { nodes, edges } = row;
  if (!Array.isArray(nodes) || !Array.isArray(edges)) return false;
  const nodeType = (node: unknown, type: string): string | null => {
    if (typeof node !== 'object' || node === null) return null;
    const { id, type: nodeTypeValue } = node as { id?: unknown; type?: unknown };
    return typeof id === 'string' && nodeTypeValue === type ? id : null;
  };
  const gates = nodes.map((node) => nodeType(node, 'human_approval')).filter((id): id is string => id !== null);
  const schedules = new Set(nodes.map((node) => nodeType(node, 'schedule')).filter((id): id is string => id !== null));
  if (gates.length === 0 || schedules.size === 0) return false;
  const bySource = new Map<string, string[]>();
  for (const edge of edges) {
    if (typeof edge !== 'object' || edge === null) continue;
    const { source, target, kind } = edge as { source?: unknown; target?: unknown; kind?: unknown };
    if (kind !== 'forward' || typeof source !== 'string' || typeof target !== 'string') continue;
    const previous = bySource.get(source);
    bySource.set(source, previous === undefined ? [target] : [...previous, target]);
  }
  return gates.some((gate) => reachesSchedule(gate, schedules, bySource));
}

export async function pipelineHoldsPublish(supabase: SupabaseClient, userId: string, personaId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('persona_pipelines')
    .select('nodes, edges')
    .eq('user_id', userId)
    .eq('persona_id', personaId)
    .eq('is_default', true)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (data !== null) return hasGateBeforeSchedule(data as GraphRow);
  const fallback = await supabase
    .from('persona_pipelines')
    .select('nodes, edges')
    .eq('user_id', userId)
    .eq('persona_id', personaId)
    .eq('slug', PIPELINE_DEFAULT_SLUG)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (fallback.error) throw fallback.error;
  return fallback.data === null ? false : hasGateBeforeSchedule(fallback.data as GraphRow);
}

export async function resolvePublishApprovalMode(
  supabase: SupabaseClient,
  userId: string,
  personaId: string | null,
  gateMode: ApprovalMode,
): Promise<ApprovalMode> {
  if (personaId === null) return gateMode;
  const holds = await pipelineHoldsPublish(supabase, userId, personaId);
  return holds ? 'approval' : gateMode;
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
