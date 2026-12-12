const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

export type WakeupKind = 'slot' | 'media' | 'token' | 'metrics';

const KEY_SHAPES: ReadonlyArray<readonly [RegExp, WakeupKind]> = [
  [new RegExp(`^slot:${UUID}$`), 'slot'],
  [new RegExp(`^media:(?:video_upload|slot_image):${UUID}$`), 'media'],
  [new RegExp(`^token:${UUID}$`), 'token'],
  [new RegExp(`^metrics:${UUID}$`), 'metrics'],
];

function shapeOf(candidate: string): WakeupKind | null {
  const shape = KEY_SHAPES.find(([pattern]) => pattern.test(candidate));
  return shape === undefined ? null : shape[1];
}

export const ROUTE_BY_KIND: Readonly<Record<WakeupKind, string>> = {
  slot: '/api/internal/publish-slot',
  media: '/api/internal/expire-media',
  token: '/api/internal/refresh-token',
  metrics: '/api/internal/collect-metrics',
};

export function isValidKey(candidate: string): boolean {
  return shapeOf(candidate) !== null;
}

export function kindOfKey(key: string): WakeupKind {
  const kind = shapeOf(key);
  if (kind === null) throw new Error('invalid wakeup key');
  return kind;
}

export function httpsOrigin(configured: string): string {
  let parsed: URL;
  try {
    parsed = new URL(configured);
  } catch (error) {
    throw new Error(`VERCEL_ORIGIN is not a valid URL: ${String(error)}`);
  }
  const bareOrigin = configured.replace(/\/$/, '');
  if (parsed.protocol !== 'https:' || parsed.origin !== bareOrigin) {
    throw new Error('VERCEL_ORIGIN must be a bare https origin');
  }
  return parsed.origin;
}

export function targetUrlFor(key: string, configuredOrigin: string): string {
  return httpsOrigin(configuredOrigin) + ROUTE_BY_KIND[kindOfKey(key)];
}
