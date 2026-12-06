import { z } from 'zod';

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
