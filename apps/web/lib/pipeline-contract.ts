import { PIPELINE_STATUSES, type PipelineStatus } from '@/lib/contracts/pipeline';

export { PIPELINE_STATUSES, type PipelineStatus };

export const PIPELINE_SCRIPT_MAX = 20_000;
export const PIPELINE_ERROR_MAX = 1_000;
export const PIPELINE_REASON_MAX = 1_000;
export const PIPELINE_TITLE_MAX = 200;
export const PIPELINE_DESCRIPTION_MAX = 5_000;
export const PIPELINE_LIST_LIMIT = 200;

export const PIPELINE_ATTENTION_STATUSES: readonly PipelineStatus[] = [
  'prompt_failed',
  'script_awaiting_approval',
  'video_awaiting_approval',
];

const KANBAN_COLUMN = {
  prompt: 'prompt',
  prompt_failed: 'prompt',
  rejected: 'prompt',
  script_awaiting_approval: 'script',
  video_generating: 'video',
  video_awaiting_approval: 'video',
  scheduled: 'scheduled',
} as const;

export type PipelineColumn = (typeof KANBAN_COLUMN)[PipelineStatus];

export function isPipelineStatus(value: unknown): value is PipelineStatus {
  return typeof value === 'string' && (PIPELINE_STATUSES as readonly string[]).includes(value);
}

export function pipelineColumn(status: PipelineStatus): PipelineColumn {
  return KANBAN_COLUMN[status];
}

export type PipelineStatusMove = 'allowed' | 'owner' | null;

export function pipelineStatusMove(from: PipelineStatus, to: PipelineStatus): PipelineStatusMove {
  if (from === to) return null;
  if (to === 'rejected') {
    if (from === 'script_awaiting_approval' || from === 'video_awaiting_approval') return 'owner';
    return null;
  }
  if (to === 'prompt' && (from === 'prompt_failed' || from === 'rejected')) return 'allowed';
  if (from === 'prompt' && to === 'prompt_failed') return 'allowed';
  if (from === 'prompt' && to === 'script_awaiting_approval') return 'allowed';
  if (from === 'script_awaiting_approval' && to === 'video_generating') return 'allowed';
  if (from === 'video_generating' && to === 'video_awaiting_approval') return 'allowed';
  if (from === 'video_awaiting_approval' && to === 'scheduled') return 'allowed';
  return null;
}

export function resolvePublishInstant(
  currentSlot: string,
  publishAt: unknown,
  publishNow: boolean,
  now: Date,
): { ok: true; value: string } | { ok: false; error: string } {
  if (publishNow) return { ok: true, value: now.toISOString() };
  if (publishAt !== undefined && publishAt !== null) {
    if (typeof publishAt !== 'string' || Number.isNaN(Date.parse(publishAt))) {
      return { ok: false, error: 'publishAt must be a timestamp.' };
    }
    const at = Date.parse(publishAt);
    if (at <= now.getTime()) return { ok: false, error: 'publishAt must be in the future.' };
    return { ok: true, value: new Date(at).toISOString() };
  }
  const current = Date.parse(currentSlot);
  if (!Number.isNaN(current) && current > now.getTime()) return { ok: true, value: new Date(current).toISOString() };
  return { ok: false, error: 'publishAt is required.' };
}
