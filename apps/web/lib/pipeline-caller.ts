import { storedPersonaIds } from '@/lib/api-keys';
import type { PipelineCaller, PipelineResult } from '@/lib/pipeline-posts';

export interface PipelineAuth {
  userId: string;
  isApiKey?: boolean;
  keyId?: string;
  personaIds?: string[] | null;
}

export function pipelineCaller(auth: PipelineAuth): PipelineResult<PipelineCaller> {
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
