import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';
import { METRICS_WINDOWS, type MetricsWindow } from './metrics.js';

import { COMPARISON_LABELS } from './experiment-tests-limits.js';

export { COMPARISON_LABELS };

const DEFAULT_COMPARISON_WINDOW: MetricsWindow = '7d';

export const PROMPT_VERSION_SOURCES = ['official', 'user'] as const;
export type PromptVersionSource = (typeof PROMPT_VERSION_SOURCES)[number];

const PromptComparisonQuerySchema = z.strictObject({
  window: z.enum(METRICS_WINDOWS).optional(),
});

export function parseComparisonWindow(params: URLSearchParams): MetricsWindow | { error: string } {
  for (const key of params.keys()) {
    if (key !== 'window') return { error: 'Unknown query parameter.' };
  }
  const windows = params.getAll('window');
  if (windows.length > 1) return { error: 'Duplicate window parameter.' };
  if (windows.length === 0) return DEFAULT_COMPARISON_WINDOW;
  const parsed = PromptComparisonQuerySchema.safeParse({ window: windows[0] });
  if (!parsed.success) return { error: `window must be one of ${METRICS_WINDOWS.join(', ')}.` };
  return parsed.data.window ?? DEFAULT_COMPARISON_WINDOW;
}

const PublishGuardrailSchema = z.object({
  failed: z.number().int().nonnegative(),
  attempted: z.number().int().nonnegative(),
});

const PromptResultSchema = z.object({
  versionId: z.string().nullable(),
  slug: z.string().nullable(),
  title: z.string().nullable(),
  version: z.number().nullable(),
  hash: z.string().nullable(),
  source: z.enum(PROMPT_VERSION_SOURCES).nullable(),
  videos: z.number(),
  views: z.array(z.number()),
  medianViews: z.number().nullable(),
  lift: z.number().nullable(),
  pValue: z.number().nullable(),
  label: z.enum(COMPARISON_LABELS),
  direction: z.enum(['above', 'below']).nullable(),
  publishFailures: PublishGuardrailSchema,
});

const AccountResultSchema = z.object({
  provider: z.string(),
  accountId: z.string(),
  videos: z.number(),
  baselineViews: z.number().nullable(),
  prompts: z.array(PromptResultSchema),
});

export const PromptComparisonResponseSchema = z.object({
  success: z.literal(true),
  window: z.enum(METRICS_WINDOWS),
  accounts: z.array(AccountResultSchema),
  truncated: z.boolean(),
});

export type PromptComparisonResponse = z.infer<typeof PromptComparisonResponseSchema>;

export const getPromptComparison = defineEndpoint({
  method: 'GET',
  path: '/api/experiments',
  query: PromptComparisonQuerySchema,
  response: PromptComparisonResponseSchema,
});
