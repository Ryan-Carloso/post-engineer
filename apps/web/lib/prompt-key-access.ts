import type { SupabaseClient } from '@supabase/supabase-js';
import { isPersonaAllowed, isScopedApiKey, type PersonaScopeContext } from '@/lib/api-keys';
import { logger } from '@/lib/logger';
import type { PipelineScope } from '@/lib/pipeline-contract';
import { loadKeyGrants } from '@/lib/pipeline-permissions';

const PROMPT_AUTHOR_SCOPE: PipelineScope = 'scripts:create';

export type PromptKeyAuth = PersonaScopeContext & { keyId?: string };

export type PromptAccess = 'manage' | 'author' | 'public';

export async function resolvePromptAccess(supabase: SupabaseClient, auth: PromptKeyAuth): Promise<PromptAccess | 'error'> {
  if (!isScopedApiKey(auth)) return 'manage';
  const { keyId, personaIds } = auth;
  if (keyId === undefined || personaIds.length === 0) return 'public';
  const loaded = await loadKeyGrants(supabase, keyId);
  if (loaded.error !== null || loaded.grants === null) {
    logger.error('[prompt-key-access] key permission lookup failed', loaded.error, { keyId });
    return 'error';
  }
  const authors = loaded.grants.some(
    (grant) => isPersonaAllowed(personaIds, grant.personaId) && grant.scopes.includes(PROMPT_AUTHOR_SCOPE),
  );
  return authors ? 'author' : 'public';
}
