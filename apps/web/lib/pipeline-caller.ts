import type { ApprovalMode } from '@/lib/api-keys';
import type { PipelineCaller, PipelineResult } from '@/lib/pipeline-posts';

export interface PipelineAuth {
  userId: string;
  isApiKey?: boolean;
  keyId?: string;
  personaIds?: string[] | null;
  approvalMode?: ApprovalMode;
}

export function pipelineCaller(auth: PipelineAuth): PipelineResult<PipelineCaller> {
  if (auth.isApiKey !== true) {
    return {
      ok: true,
      value: { userId: auth.userId, isApiKey: false, keyId: null, personaIds: null, approvalMode: 'yolo' },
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
      personaIds: Array.isArray(auth.personaIds) ? auth.personaIds : auth.personaIds === null ? null : [],
      approvalMode: auth.approvalMode ?? 'approval',
    },
  };
}
