export const RETENTION_DROP_MIN_FRACTION = 0.05;
export const RETENTION_OPENING_END_RATIO = 0.1;
export const RETENTION_ENDING_START_RATIO = 0.9;
export const RETENTION_DROP_PHASES = ['opening', 'middle', 'ending'] as const;
export type RetentionDropPhase = (typeof RETENTION_DROP_PHASES)[number];
