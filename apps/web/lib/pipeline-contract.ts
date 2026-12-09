import { PIPELINE_LIFECYCLE, PIPELINE_STATUSES, type PipelineStatus } from '@/lib/contracts/pipeline';

export { PIPELINE_LIFECYCLE, PIPELINE_STATUSES, type PipelineStatus };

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

const MOVE_PERMISSION: Record<string, Exclude<PipelineStatusMove, null>> = {
  'prompt->prompt_failed': 'allowed',
  'prompt->script_awaiting_approval': 'allowed',
  'prompt_failed->prompt': 'allowed',
  'rejected->prompt': 'allowed',
  'script_awaiting_approval->video_generating': 'allowed',
  'script_awaiting_approval->rejected': 'owner',
  'video_generating->video_awaiting_approval': 'allowed',
  'video_awaiting_approval->rejected': 'owner',
  'video_awaiting_approval->scheduled': 'allowed',
};

const moveKey = (from: PipelineStatus, to: PipelineStatus): string => `${from}->${to}`;

for (const { from, to } of PIPELINE_LIFECYCLE.transitions()) {
  if (!(moveKey(from, to) in MOVE_PERMISSION)) {
    throw new Error(`Pipeline move ${moveKey(from, to)} has no permission rule.`);
  }
}

for (const key of Object.keys(MOVE_PERMISSION)) {
  const [from, to] = key.split('->') as [PipelineStatus, PipelineStatus];
  if (!PIPELINE_LIFECYCLE.canTransition(from, to)) {
    throw new Error(`Pipeline permission rule ${key} is not a lifecycle move.`);
  }
}

export function pipelineStatusMove(from: PipelineStatus, to: PipelineStatus): PipelineStatusMove {
  if (from === to) return null;
  return MOVE_PERMISSION[moveKey(from, to)] ?? null;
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
