import { createHmac, timingSafeEqual } from 'node:crypto';

const WAKEUP_MAX_AGE_SECONDS = 5 * 60;

export type WakeupSignatureCheck =
  | { ok: true }
  | { ok: false; reason: 'missing' | 'stale' | 'mismatch' };

export function signWakeupBody(secret: string, timestamp: string, rawBody: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

function sameHex(expected: string, received: string): boolean {
  if (!/^[0-9a-f]+$/i.test(received) || received.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(received.toLowerCase(), 'hex'));
}

export function checkWakeupHeaders(input: {
  timestamp: string | null;
  signature: string | null;
  now: Date;
}): { ok: true; timestamp: string; signature: string } | { ok: false; reason: 'missing' | 'stale' } {
  const { timestamp, signature } = input;
  if (timestamp === null || signature === null) return { ok: false, reason: 'missing' };
  if (!/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: 'missing' };
  const ageSeconds = Math.abs(input.now.getTime() / 1000 - Number(timestamp));
  if (ageSeconds > WAKEUP_MAX_AGE_SECONDS) return { ok: false, reason: 'stale' };
  return { ok: true, timestamp, signature };
}

export function verifyWakeupSignature(input: {
  secret: string;
  timestamp: string | null;
  signature: string | null;
  rawBody: string;
  now: Date;
}): WakeupSignatureCheck {
  const headers = checkWakeupHeaders(input);
  if (!headers.ok) return headers;
  const expected = signWakeupBody(input.secret, headers.timestamp, input.rawBody);
  return sameHex(expected, headers.signature) ? { ok: true } : { ok: false, reason: 'mismatch' };
}
