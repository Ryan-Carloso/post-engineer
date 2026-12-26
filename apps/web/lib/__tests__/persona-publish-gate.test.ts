import { describe, expect, it } from 'vitest';
import { resolvePublishGate, validateDirectPersonaBinding } from '@/lib/persona-publish-gate';

const KEY_ID = 'key-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';

describe('resolvePublishGate', () => {
  it('lets a web session publish', () => {
    expect(resolvePublishGate({ userId: 'user-1' })).toEqual({ ok: true });
  });

  it('lets an API key publish to any persona of its user', () => {
    expect(resolvePublishGate({ userId: 'user-1', isApiKey: true, keyId: KEY_ID })).toEqual({ ok: true });
  });

  it('rejects an API key call without a key id', () => {
    expect(resolvePublishGate({ userId: 'user-1', isApiKey: true })).toEqual({
      ok: false,
      failure: { status: 403, error: 'API key is required.' },
    });
    expect(resolvePublishGate({ userId: 'user-1', isApiKey: true, keyId: 7 as unknown as string })).toEqual({
      ok: false,
      failure: { status: 403, error: 'API key is required.' },
    });
  });
});

describe('validateDirectPersonaBinding', () => {
  function bindingSupabase() {
    return {
      from: (table: string) => {
        if (table === 'personas') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({ maybeSingle: async () => ({ data: { id: PERSONA_ID }, error: null }) }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: async () => ({
              data: [{ provider: 'youtube', provider_account_id: 'ch-auto' }],
              error: null,
            }),
          }),
        };
      },
    } as never;
  }

  it('accepts only accounts bound to the named persona', async () => {
    const supabase = bindingSupabase();
    await expect(validateDirectPersonaBinding(supabase, 'user-1', PERSONA_ID, 'youtube', ['ch-auto'])).resolves.toBeNull();
    await expect(validateDirectPersonaBinding(supabase, 'user-1', PERSONA_ID, 'youtube', ['ch-unbound'])).resolves.toMatchObject({
      ok: false,
      failure: { status: 400, field: 'personaId' },
    });
    await expect(validateDirectPersonaBinding(supabase, 'user-1', PERSONA_ID, 'youtube', [])).resolves.toMatchObject({
      ok: false,
      failure: { status: 400, field: 'personaId' },
    });
  });
});
