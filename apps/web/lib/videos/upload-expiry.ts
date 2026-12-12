export const UPLOAD_HOLD_MS = 24 * 60 * 60 * 1000;

export function uploadHoldUntil(now: Date): string {
  return new Date(now.getTime() + UPLOAD_HOLD_MS).toISOString();
}
