import { z } from 'zod';

import { PipelineNameSchema, PipelineSlugSchema } from './persona-pipeline-primitives.js';
import { PromptKindSchema } from './prompts.js';

export const PipelineTemplateRoleSummarySchema = z.strictObject({
  nodeId: z.string(),
  role: z.string(),
  suggestedPromptKind: PromptKindSchema,
});

export type PipelineTemplateRoleSummary = z.infer<typeof PipelineTemplateRoleSummarySchema>;

export const PipelineTemplateSummarySchema = z.strictObject({
  slug: PipelineSlugSchema,
  name: PipelineNameSchema,
  roles: z.array(PipelineTemplateRoleSummarySchema),
});

export type PipelineTemplateSummary = z.infer<typeof PipelineTemplateSummarySchema>;
