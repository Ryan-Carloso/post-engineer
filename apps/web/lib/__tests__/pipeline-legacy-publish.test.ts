import { describe, expect, it } from 'vitest';
import { resolveLegacyPublishGate } from '@/lib/pipeline-legacy-publish';

const KEY_ID = 'key-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';

describe('resolveLegacyPublishGate', () => {
  it('lets a web session publish as yolo', () => {
    expect(resolveLegacyPublishGate({ userId: 'user-1' })).toEqual({ ok: true, approvalMode: 'yolo' });
  });

  it('lets a yolo key publish directly', () => {
    expect(
      resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true, keyId: KEY_ID, approvalMode: 'yolo' }),
    ).toEqual({ ok: true, approvalMode: 'yolo' });
  });

  it('holds an approval key, which publishes through the pipeline instead', () => {
    expect(
      resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true, keyId: KEY_ID, approvalMode: 'approval' }),
    ).toEqual({ ok: true, approvalMode: 'approval' });
  });

  it('rejects an API key call without a key id', () => {
    expect(resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true })).toEqual({
      ok: false,
      failure: { status: 403, error: 'API key is required.' },
    });
  });

  it('defaults an API key to approval when the mode is missing', () => {
    expect(resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true, keyId: KEY_ID })).toEqual({
      ok: true,
      approvalMode: 'approval',
    });
  });

  it('lets a yolo key with an empty persona list publish directly', () => {
    expect(
      resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: [], approvalMode: 'yolo' }),
    ).toEqual({ ok: true, approvalMode: 'yolo' });
  });

  it('holds a scoped approval key for approval', () => {
    expect(
      resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: [PERSONA_ID], approvalMode: 'approval' }),
    ).toEqual({ ok: true, approvalMode: 'approval' });
  });

  it('treats a non-string key id as missing', () => {
    expect(
      resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true, keyId: 7 as unknown as string }),
    ).toEqual({ ok: false, failure: { status: 403, error: 'API key is required.' } });
  });

  it('ignores the key fields on a web session', () => {
    expect(
      resolveLegacyPublishGate({ userId: 'user-1', personaIds: [PERSONA_ID], approvalMode: 'approval' }),
    ).toEqual({ ok: true, approvalMode: 'yolo' });
  });

  it('keeps the approval default for a key with a persona scope', () => {
    expect(
      resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: [PERSONA_ID] }),
    ).toEqual({ ok: true, approvalMode: 'approval' });
  });

  it('lets an unrestricted approval key through the gate and keeps its mode', () => {
    expect(
      resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: null, approvalMode: 'approval' }),
    ).toEqual({ ok: true, approvalMode: 'approval' });
  });

  it('never fails a key that carries an id, whatever its scope', () => {
    for (const personaIds of [null, [], [PERSONA_ID]]) {
      for (const approvalMode of ['yolo', 'approval'] as const) {
        expect(
          resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds, approvalMode }),
        ).toEqual({ ok: true, approvalMode });
      }
    }
  });
});
