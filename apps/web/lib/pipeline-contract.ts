export const PIPELINE_STATUSES = [
  'prompt',
  'prompt_failed',
  'script_awaiting_approval',
  'video_generating',
  'video_awaiting_approval',
  'scheduled',
  'rejected',
] as const;

export type PipelineStatus = (typeof PIPELINE_STATUSES)[number];

export const PIPELINE_SCOPES = [
  'scripts:create',
  'videos:upload',
  'approve',
  'schedule',
  'publish',
] as const;

export type PipelineScope = (typeof PIPELINE_SCOPES)[number];

export const DEFAULT_PERSONA_SCOPES: readonly PipelineScope[] = ['scripts:create', 'videos:upload'];

export const LEGACY_APPROVAL_SCOPES: readonly PipelineScope[] = ['scripts:create', 'videos:upload', 'schedule'];

export const PIPELINE_SCRIPT_MAX = 20_000;
export const PIPELINE_ERROR_MAX = 1_000;
export const PIPELINE_REASON_MAX = 1_000;
export const PIPELINE_TITLE_MAX = 200;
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

export function isPipelineScope(value: unknown): value is PipelineScope {
  return typeof value === 'string' && (PIPELINE_SCOPES as readonly string[]).includes(value);
}

export function pipelineColumn(status: PipelineStatus): PipelineColumn {
  return KANBAN_COLUMN[status];
}

export function scopesForStatusMove(
  from: PipelineStatus,
  to: PipelineStatus,
  publishNow: boolean,
): PipelineScope[] | 'session' | null {
  if (from === to) return null;
  if (to === 'rejected') {
    if (from === 'script_awaiting_approval' || from === 'video_awaiting_approval') return 'session';
    return null;
  }
  if (to === 'prompt' && (from === 'prompt_failed' || from === 'rejected')) return ['scripts:create'];
  if (from === 'prompt' && to === 'prompt_failed') return ['scripts:create'];
  if (from === 'prompt' && to === 'script_awaiting_approval') return ['scripts:create'];
  if (from === 'script_awaiting_approval' && to === 'video_generating') return ['approve'];
  if (from === 'video_generating' && to === 'video_awaiting_approval') return ['videos:upload'];
  if (from === 'video_awaiting_approval' && to === 'scheduled') {
    return publishNow ? ['publish'] : ['approve', 'schedule'];
  }
  return null;
}
