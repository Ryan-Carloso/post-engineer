import { storedPersonaIds } from '@/lib/api-keys';

export interface PublishScopeCaller {
  userId: string;
  isApiKey: boolean;
  keyId: string | null;
  personaIds: string[] | null;
}

type PublishScopeResult<T> = { ok: true; value: T } | { ok: false; failure: { status: number; error: string } };

export interface PublishScopeAuth {
  userId: string;
  isApiKey?: boolean;
  keyId?: string;
  personaIds?: string[] | null;
}

export function publishScopeCaller(auth: PublishScopeAuth): PublishScopeResult<PublishScopeCaller> {
  if (auth.isApiKey !== true) {
    return {
      ok: true,
      value: { userId: auth.userId, isApiKey: false, keyId: null, personaIds: null },
    };
  }
  const keyId = typeof auth.keyId === 'string' ? auth.keyId : null;
  if (keyId === null) {
    return { ok: false, failure: { status: 403, error: 'API key is required.' } };
  }
  return {
    ok: true,
    value: {
      userId: auth.userId,
      isApiKey: true,
      keyId,
      personaIds: storedPersonaIds(auth.personaIds),
    },
  };
}
