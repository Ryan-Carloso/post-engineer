import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApprovalMode } from '@/lib/api-keys';
import { loadKeyGrants } from '@/lib/pipeline-permissions';
import type { PipelineCaller, PipelineResult } from '@/lib/pipeline-posts';

export interface PipelineAuth {
  userId: string;
  isApiKey?: boolean;
  keyId?: string;
  personaIds?: string[] | null;
  approvalMode?: ApprovalMode;
}

export async function pipelineCaller(
  supabase: SupabaseClient,
  auth: PipelineAuth,
): Promise<PipelineResult<PipelineCaller>> {
  if (auth.isApiKey !== true) {
    return { ok: true, value: { userId: auth.userId, isApiKey: false, keyId: null, grants: 'all', legacyScopes: null } };
  }
  const keyId = typeof auth.keyId === 'string' ? auth.keyId : null;
  if (keyId === null) {
    return { ok: false, failure: { status: 403, error: 'API key is required.' } };
  }
  const loaded = await loadKeyGrants(supabase, keyId);
  if (loaded.error !== null || loaded.grants === null) {
    return { ok: false, failure: { status: 500, error: 'Failed to read API key permissions.' } };
  }
  return { ok: true, value: { userId: auth.userId, isApiKey: true, keyId, grants: loaded.grants, legacyScopes: null } };
}
