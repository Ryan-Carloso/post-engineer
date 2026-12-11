import { z } from 'zod';

import { defineStateMachine } from './state-machine.js';

export const PIPELINE_STATUSES = [
  'prompt',
  'prompt_failed',
  'script_awaiting_approval',
  'video_generating',
  'video_awaiting_approval',
  'scheduled',
  'rejected',
] as const;

export const PipelineStatusSchema = z.enum(PIPELINE_STATUSES);

export type PipelineStatus = z.infer<typeof PipelineStatusSchema>;

export const PIPELINE_LIFECYCLE = defineStateMachine({
  initial: 'prompt',
  states: PIPELINE_STATUSES,
  terminals: ['scheduled'],
  transitions: {
    prompt: ['prompt_failed', 'script_awaiting_approval'],
    prompt_failed: ['prompt'],
    script_awaiting_approval: ['video_generating', 'rejected'],
    video_generating: ['video_awaiting_approval'],
    video_awaiting_approval: ['scheduled', 'rejected'],
    scheduled: [],
    rejected: ['prompt'],
  },
});
