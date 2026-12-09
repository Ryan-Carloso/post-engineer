import { describe, expect, it } from 'vitest';
import { resolveLegacyPublishGate } from '@/lib/pipeline-legacy-publish';

const KEY_ID = 'key-1';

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
});
