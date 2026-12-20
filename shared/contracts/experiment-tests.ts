import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';
import { COMPARISON_LABELS } from './experiments.js';
import { PERSONA_CONTEXT_LIFT_WINDOW } from './persona-memory-limits.js';
import { THUMBNAIL_TAG_KEYS } from './thumbnail-tags-vocabulary.js';

export const EXPERIMENT_VARIABLES = ['hook', 'thumbnail', 'title'] as const;
export type ExperimentVariable = (typeof EXPERIMENT_VARIABLES)[number];
export const EXPERIMENT_METRICS = ['retention', 'views_lift'] as const;
export type ExperimentMetric = (typeof EXPERIMENT_METRICS)[number];
export const EXPERIMENT_METRIC_BY_VARIABLE = {
  hook: 'retention',
  thumbnail: 'views_lift',
  title: 'views_lift',
} as const satisfies Record<ExperimentVariable, ExperimentMetric>;
export const EXPERIMENT_STATUSES = ['queued', 'awaiting_owner', 'running', 'finished', 'stopped'] as const;
export const EXPERIMENT_STOPPERS = ['owner', 'agent'] as const;
export type ExperimentStopper = (typeof EXPERIMENT_STOPPERS)[number];
export const EXPERIMENT_ARMS = ['a', 'b'] as const;
export type ExperimentArm = (typeof EXPERIMENT_ARMS)[number];
export const EXPERIMENT_PROVIDER = 'youtube';
export const EXPERIMENT_METRIC_WINDOW = PERSONA_CONTEXT_LIFT_WINDOW;

export const EXPERIMENT_TARGET_MIN = 5;
export const EXPERIMENT_TARGET_MAX = 20;
export const EXPERIMENT_TARGET_RECOMMENDED = 10;
export const EXPERIMENT_HYPOTHESIS_MAX_CHARS = 300;
export const EXPERIMENT_VARIANT_NAME_MAX_CHARS = 80;
export const EXPERIMENT_VARIANT_DESCRIPTION_MAX_CHARS = 500;
export const EXPERIMENT_ACCOUNT_ID_MAX_CHARS = 200;
export const EXPERIMENT_QUEUE_MAX = 10;
export const EXPERIMENT_ASSIGNMENT_HOLD_HOURS = 48;
export const EXPERIMENT_LIST_LIMIT = 50;

const UUID = z.string().uuid();
const Trimmed = (max: number) => z.string().trim().min(1).max(max);

const VariantInputSchema = z.strictObject({
  name: Trimmed(EXPERIMENT_VARIANT_NAME_MAX_CHARS),
  description: Trimmed(EXPERIMENT_VARIANT_DESCRIPTION_MAX_CHARS),
});

export const QueueExperimentBodySchema = z
  .strictObject({
    personaId: UUID,
    accountId: Trimmed(EXPERIMENT_ACCOUNT_ID_MAX_CHARS),
    variable: z.enum(EXPERIMENT_VARIABLES),
    hypothesis: Trimmed(EXPERIMENT_HYPOTHESIS_MAX_CHARS),
    variantA: VariantInputSchema,
    variantB: VariantInputSchema,
    targetPerVariant: z.number().int().min(EXPERIMENT_TARGET_MIN).max(EXPERIMENT_TARGET_MAX),
    thumbnailTag: z.enum(THUMBNAIL_TAG_KEYS).optional(),
  })
  .superRefine((body, ctx) => {
    if (body.thumbnailTag !== undefined && body.variable !== 'thumbnail') {
      ctx.addIssue({ code: 'custom', path: ['thumbnailTag'], message: 'thumbnailTag only applies to a thumbnail test' });
    }
    if (body.variantA.name.toLowerCase() === body.variantB.name.toLowerCase()) {
      ctx.addIssue({ code: 'custom', path: ['variantB', 'name'], message: 'the two variants need different names' });
    }
  });

export type QueueExperimentBody = z.infer<typeof QueueExperimentBodySchema>;

export const NextVariantBodySchema = z.strictObject({
  personaId: UUID,
  accountId: Trimmed(EXPERIMENT_ACCOUNT_ID_MAX_CHARS),
});

export const ListExperimentsQuerySchema = z.strictObject({ personaId: UUID });

const ArmResultSchema = z.strictObject({
  posts: z.number().int().nonnegative(),
  median: z.number().nullable(),
  lift: z.number().nullable(),
  pValue: z.number().nullable(),
  label: z.enum(COMPARISON_LABELS),
  direction: z.enum(['above', 'below']).nullable(),
});

export type ExperimentArmResult = z.infer<typeof ArmResultSchema>;

export const ExperimentResultSchema = z.strictObject({
  metric: z.enum(EXPERIMENT_METRICS),
  window: z.literal(EXPERIMENT_METRIC_WINDOW),
  pairs: z.number().int().nonnegative(),
  label: z.enum(COMPARISON_LABELS),
  leader: z.enum(EXPERIMENT_ARMS).nullable(),
  pValue: z.number().nullable(),
  difference: z.number().nullable(),
  arms: z.strictObject({ a: ArmResultSchema, b: ArmResultSchema }),
});

export type ExperimentResult = z.infer<typeof ExperimentResultSchema>;

const VariantSchema = z.object({ name: z.string(), description: z.string() });

export const ExperimentTestSchema = z.object({
  id: z.string(),
  personaId: z.string(),
  provider: z.string(),
  accountId: z.string(),
  variable: z.enum(EXPERIMENT_VARIABLES),
  metric: z.enum(EXPERIMENT_METRICS),
  hypothesis: z.string(),
  variantA: VariantSchema,
  variantB: VariantSchema,
  thumbnailTag: z.enum(THUMBNAIL_TAG_KEYS).nullable(),
  targetPerVariant: z.number().int(),
  status: z.enum(EXPERIMENT_STATUSES),
  stoppedBy: z.enum(EXPERIMENT_STOPPERS).nullable(),
  queuePosition: z.number().int(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
  result: ExperimentResultSchema.nullable(),
});

export type ExperimentTest = z.infer<typeof ExperimentTestSchema>;

export const ExperimentAssignmentSchema = z.object({
  assignmentId: z.string(),
  experimentId: z.string(),
  variable: z.enum(EXPERIMENT_VARIABLES),
  arm: z.enum(EXPERIMENT_ARMS),
  armIndex: z.number().int(),
  variant: VariantSchema,
  thumbnailTag: z.enum(THUMBNAIL_TAG_KEYS).nullable(),
  expiresAt: z.string(),
});

export type ExperimentAssignment = z.infer<typeof ExperimentAssignmentSchema>;

const TestResponseSchema = z.object({ success: z.literal(true), test: ExperimentTestSchema });

export const ListExperimentTestsResponseSchema = z.object({
  success: z.literal(true),
  tests: z.array(ExperimentTestSchema),
});

export const NextVariantResponseSchema = z.object({
  success: z.literal(true),
  assignment: ExperimentAssignmentSchema.nullable(),
});

export const listExperimentTests = defineEndpoint({
  method: 'GET',
  path: '/api/experiments/tests',
  query: ListExperimentsQuerySchema,
  response: ListExperimentTestsResponseSchema,
});

export const queueExperimentTest = defineEndpoint({
  method: 'POST',
  path: '/api/experiments/tests',
  body: QueueExperimentBodySchema,
  response: TestResponseSchema,
});

export const nextExperimentVariant = defineEndpoint({
  method: 'POST',
  path: '/api/experiments/tests/next-variant',
  body: NextVariantBodySchema,
  response: NextVariantResponseSchema,
});

export const stopExperimentTest = defineEndpoint({
  method: 'POST',
  path: '/api/experiments/tests/:id/stop',
  response: TestResponseSchema,
});
