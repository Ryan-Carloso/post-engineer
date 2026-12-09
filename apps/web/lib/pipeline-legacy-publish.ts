import type { ApprovalMode } from '@/lib/api-keys';
import type { PipelineAuth } from '@/lib/pipeline-caller';
import { pipelineCaller } from '@/lib/pipeline-caller';

export type LegacyPublishGate =
  | { ok: true; approvalMode: ApprovalMode }
  | { ok: false; failure: { status: 403 | 500; error: string } };

export function resolveLegacyPublishGate(auth: PipelineAuth): LegacyPublishGate {
  if (auth.isApiKey !== true) return { ok: true, approvalMode: 'yolo' };
  const caller = pipelineCaller(auth);
  if (!caller.ok) {
    const status = caller.failure.status === 403 ? 403 : 500;
    return { ok: false, failure: { status, error: caller.failure.error } };
  }
  return { ok: true, approvalMode: caller.value.approvalMode };
}
