export const PUBLIC_FEATURES = [
  'personas',
  'persona-bible',
  'video-pipeline',
  'approval',
  'metrics',
] as const;
export type PublicFeature = (typeof PUBLIC_FEATURES)[number];
