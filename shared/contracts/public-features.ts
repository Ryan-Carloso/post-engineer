export const PUBLIC_FEATURES = [
  'personas',
  'persona-bible',
  'metrics',
] as const;
export type PublicFeature = (typeof PUBLIC_FEATURES)[number];
