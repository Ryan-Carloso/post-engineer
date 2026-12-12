import { describe, expect, it } from 'vitest';
import {
  mediaWakeupKey,
  metricsWakeupKey,
  parseWakeupKey,
  slotWakeupKey,
  tokenWakeupKey,
} from '@/lib/dispatch/keys';
import { signWakeupBody, verifyWakeupSignature } from '@/lib/dispatch/signature';

const ID = '00000000-0000-4000-8000-000000000001';

describe('wake-up keys', () => {
  it('round-trips every kind', () => {
    expect(parseWakeupKey(slotWakeupKey(ID))).toEqual({ kind: 'slot', mediaKind: null, id: ID });
    expect(parseWakeupKey(tokenWakeupKey(ID))).toEqual({ kind: 'token', mediaKind: null, id: ID });
    expect(parseWakeupKey(metricsWakeupKey(ID))).toEqual({ kind: 'metrics', mediaKind: null, id: ID });
    expect(parseWakeupKey(mediaWakeupKey('video_upload', ID))).toEqual({ kind: 'media', mediaKind: 'video_upload', id: ID });
    expect(parseWakeupKey(mediaWakeupKey('slot_image', ID))).toEqual({ kind: 'media', mediaKind: 'slot_image', id: ID });
  });

  it('rejects anything else', () => {
    for (const key of ['', 'slot:', `slot:${ID}x`, `post:${ID}`, 'slot:../etc', `media:other:${ID}`, `media:slot:${ID}`]) {
      expect(parseWakeupKey(key)).toBeNull();
    }
  });
});

describe('wake-up signature', () => {
  const body = '{"key":"slot:00000000-0000-4000-8000-000000000001","at":1700000000000,"version":3}';
  const now = new Date(1_700_000_000_000);

  it('matches the vector the Worker signs with', () => {
    expect(signWakeupBody('test-secret', '1700000000', body)).toBe(
      '450297c648635d10059c049b7d76bde0b00224e4a33e25ed0c737c6ba4af4c4f',
    );
  });

  it('accepts a fresh, correct signature', () => {
    const signature = signWakeupBody('test-secret', '1700000000', body);
    expect(verifyWakeupSignature({ secret: 'test-secret', timestamp: '1700000000', signature, rawBody: body, now })).toEqual({ ok: true });
  });

  it('rejects a changed body, a wrong secret, an old timestamp and missing headers', () => {
    const signature = signWakeupBody('test-secret', '1700000000', body);
    expect(verifyWakeupSignature({ secret: 'test-secret', timestamp: '1700000000', signature, rawBody: `${body} `, now })).toEqual({ ok: false, reason: 'mismatch' });
    expect(verifyWakeupSignature({ secret: 'other', timestamp: '1700000000', signature, rawBody: body, now })).toEqual({ ok: false, reason: 'mismatch' });
    expect(verifyWakeupSignature({ secret: 'test-secret', timestamp: '1700000000', signature, rawBody: body, now: new Date(now.getTime() + 301_000) })).toEqual({ ok: false, reason: 'stale' });
    expect(verifyWakeupSignature({ secret: 'test-secret', timestamp: null, signature, rawBody: body, now })).toEqual({ ok: false, reason: 'missing' });
    expect(verifyWakeupSignature({ secret: 'test-secret', timestamp: '1700000000', signature: 'zz', rawBody: body, now })).toEqual({ ok: false, reason: 'mismatch' });
  });
});
