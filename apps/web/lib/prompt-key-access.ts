import { isScopedApiKey, type PersonaScopeContext } from '@/lib/api-keys';

export type PromptKeyAuth = PersonaScopeContext & { keyId?: string };

export type PromptAccess = 'manage' | 'author' | 'public';

export async function resolvePromptAccess(auth: PromptKeyAuth): Promise<PromptAccess> {
  if (!isScopedApiKey(auth)) return 'manage';
  return auth.personaIds.length === 0 ? 'public' : 'author';
}
