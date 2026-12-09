import { describe, expect, it } from 'vitest';
import { pipelineCaller } from '@/lib/pipeline-caller';

const KEY_ID = 'key-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';

describe('pipelineCaller', () => {
  it('gives a web session every persona and no approval wait', () => {
    expect(pipelineCaller({ userId: 'user-1' })).toEqual({
      ok: true,
      value: { userId: 'user-1', isApiKey: false, keyId: null, personaIds: null, approvalMode: 'yolo' },
    });
  });

  it('carries the persona scope and the approval mode of an API key', () => {
    expect(
      pipelineCaller({
        userId: 'user-1',
        isApiKey: true,
        keyId: KEY_ID,
        personaIds: [PERSONA_ID],
        approvalMode: 'approval',
      }),
    ).toEqual({
      ok: true,
      value: { userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: [PERSONA_ID], approvalMode: 'approval' },
    });
  });

  it('treats a key without persona ids as reaching every persona', () => {
    const caller = pipelineCaller({ userId: 'user-1', isApiKey: true, keyId: KEY_ID, approvalMode: 'yolo' });
    expect(caller.ok && caller.value.personaIds).toBeNull();
  });

  it('defaults an API key to approval when the mode is missing', () => {
    const caller = pipelineCaller({ userId: 'user-1', isApiKey: true, keyId: KEY_ID });
    expect(caller.ok && caller.value.approvalMode).toBe('approval');
  });

  it('rejects an API key call without a key id', () => {
    expect(pipelineCaller({ userId: 'user-1', isApiKey: true })).toEqual({
      ok: false,
      failure: { status: 403, error: 'API key is required.' },
    });
  });
});
