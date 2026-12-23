import { describe, expect, it } from 'vitest';
import { publishScopeCaller } from '@/lib/publish-scope-auth';

const KEY_ID = 'key-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';

describe('publishScopeCaller', () => {
  it('gives a web session every persona', () => {
    expect(publishScopeCaller({ userId: 'user-1' })).toEqual({
      ok: true,
      value: { userId: 'user-1', isApiKey: false, keyId: null, personaIds: null},
    });
  });

  it('carries the persona scope of an API key', () => {
    expect(
      publishScopeCaller({
        userId: 'user-1',
        isApiKey: true,
        keyId: KEY_ID,
        personaIds: [PERSONA_ID],
      }),
    ).toEqual({
      ok: true,
      value: { userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: [PERSONA_ID]},
    });
  });

  it('fails closed on a key without persona ids instead of reaching every persona', () => {
    const caller = publishScopeCaller({ userId: 'user-1', isApiKey: true, keyId: KEY_ID});
    expect(caller.ok && caller.value.personaIds).toEqual([]);
  });

  it('keeps an explicit empty persona list as reaching no persona', () => {
    const caller = publishScopeCaller({ userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: []});
    expect(caller.ok).toBe(true);
    if (!caller.ok) return;
    expect(caller.value.personaIds).toEqual([]);
    expect(caller.value.keyId).toBe(KEY_ID);
    expect(caller.value.isApiKey).toBe(true);
  });

  it('rejects an API key whose key id is not a string', () => {
    const rejected = publishScopeCaller({ userId: 'user-1', isApiKey: true, keyId: 42 as unknown as string });
    expect(rejected.ok).toBe(false);
    if (rejected.ok) return;
    expect(rejected.failure.status).toBe(403);
    expect(rejected.failure.error).toBe('API key is required.');
    expect(rejected).toEqual({ ok: false, failure: { status: 403, error: 'API key is required.' } });
  });

  it('carries several personas through untouched', () => {
    const caller = publishScopeCaller({ userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: [PERSONA_ID, 'persona-2']});
    expect(caller.ok).toBe(true);
    if (!caller.ok) return;
    expect(caller.value.personaIds).toEqual([PERSONA_ID, 'persona-2']);
  });

  it('rejects an API key call without a key id', () => {
    expect(publishScopeCaller({ userId: 'user-1', isApiKey: true })).toEqual({
      ok: false,
      failure: { status: 403, error: 'API key is required.' },
    });
  });
});
