import { createHmac, timingSafeEqual } from 'node:crypto';

export const WAKEUP_TIMESTAMP_HEADER = 'x-wakeup-timestamp';
export const WAKEUP_SIGNATURE_HEADER = 'x-wakeup-signature';
export const WAKEUP_MAX_AGE_SECONDS = 5 * 60;

export type WakeupSignatureCheck = { ok: true } | { ok: false; reason: 'missing' | 'stale' | 'mismatch' };

export function signWakeupBody(secret: string, timestamp: string, rawBody: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

function sameHex(expected: string, received: string): boolean {
  if (!/^[0-9a-f]+$/i.test(received) || received.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(received.toLowerCase(), 'hex'));
}

export function verifyWakeupSignature(input: {
  secret: string;
  timestamp: string | null;
  signature: string | null;
  rawBody: string;
  now: Date;
}): WakeupSignatureCheck {
  if (input.timestamp === null || input.signature === null) return { ok: false, reason: 'missing' };
  if (!/^\d{1,12}$/.test(input.timestamp)) return { ok: false, reason: 'missing' };
  const ageSeconds = Math.abs(input.now.getTime() / 1000 - Number(input.timestamp));
  if (ageSeconds > WAKEUP_MAX_AGE_SECONDS) return { ok: false, reason: 'stale' };
  const expected = signWakeupBody(input.secret, input.timestamp, input.rawBody);
  return sameHex(expected, input.signature) ? { ok: true } : { ok: false, reason: 'mismatch' };
}
