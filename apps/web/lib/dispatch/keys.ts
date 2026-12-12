const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

export type WakeupKind = 'slot' | 'media' | 'token' | 'metrics';
export type MediaWakeupKind = 'video_upload' | 'slot_image';

export interface ParsedWakeupKey {
  kind: WakeupKind;
  mediaKind: MediaWakeupKind | null;
  id: string;
}

const KEY_PATTERN = new RegExp(`^(slot|token|metrics):(${UUID})$|^media:(video_upload|slot_image):(${UUID})$`, 'i');

export function slotWakeupKey(slotId: string): string {
  return `slot:${slotId}`;
}

export function mediaWakeupKey(kind: MediaWakeupKind, id: string): string {
  return `media:${kind}:${id}`;
}

export function tokenWakeupKey(accountId: string): string {
  return `token:${accountId}`;
}

export function metricsWakeupKey(userId: string): string {
  return `metrics:${userId}`;
}

export function parseWakeupKey(key: string): ParsedWakeupKey | null {
  const match = KEY_PATTERN.exec(key);
  if (match === null) return null;
  if (match[1] !== undefined && match[2] !== undefined) {
    return { kind: match[1].toLowerCase() as WakeupKind, mediaKind: null, id: match[2].toLowerCase() };
  }
  if (match[3] !== undefined && match[4] !== undefined) {
    return { kind: 'media', mediaKind: match[3].toLowerCase() as MediaWakeupKind, id: match[4].toLowerCase() };
  }
  return null;
}
