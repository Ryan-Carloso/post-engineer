export const COMPARISON_LABELS = ['insufficient', 'no_signal', 'indicative', 'clear'] as const;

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
