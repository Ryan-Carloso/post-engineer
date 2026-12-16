import { z } from 'zod';

export function plainText(min: number, max: number) {
  return z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => {
      for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (code < 32 || code === 127) return false;
      }
      return true;
    }, { message: 'must be text without control characters' });
}

export const PIPELINE_LABEL_MAX = 60;

const PIPELINE_SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const PIPELINE_DEFAULT_SLUG = 'default';
export const PipelineSlugSchema = z.string().regex(PIPELINE_SLUG, 'must be a short slug');
export type PipelineDecision = 'approve' | 'reject';

export const PipelineNameSchema = plainText(1, PIPELINE_LABEL_MAX);
