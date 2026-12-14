import { describe, expect, it } from 'vitest';
import {
  resolveDirectPublishGate,
  resolveLegacyPublishGate,
  resolvePublishExistingGate,
  validateDirectPersonaBinding,
} from '@/lib/pipeline-legacy-publish';

const KEY_ID = 'key-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';

describe('resolveLegacyPublishGate', () => {
  it('lets a web session publish', () => {
    expect(resolveLegacyPublishGate({ userId: 'user-1' })).toEqual({ ok: true });
  });

  it('lets a key with a persona scope through the gate', () => {
    expect(
      resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: [PERSONA_ID] }),
    ).toEqual({ ok: true });
    expect(
      resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: null }),
    ).toEqual({ ok: true });
  });

  it('rejects an API key call without a key id', () => {
    expect(resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true })).toEqual({
      ok: false,
      failure: { status: 403, error: 'API key is required.' },
    });
    expect(
      resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true, keyId: 7 as unknown as string }),
    ).toEqual({ ok: false, failure: { status: 403, error: 'API key is required.' } });
  });

  it('denies a key with an empty persona list', () => {
    expect(
      resolveLegacyPublishGate({ userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: [] }),
    ).toEqual({ ok: false, failure: { status: 403, error: 'API key has no persona permissions.', code: 'PERSONA_SCOPE_DENIED' } });
  });

  it('ignores the key fields on a web session', () => {
    expect(resolveLegacyPublishGate({ userId: 'user-1', personaIds: [PERSONA_ID] })).toEqual({ ok: true });
  });
});

describe('resolveLegacyPublishGate persona scope', () => {
  it('denies a persona outside the key scope', () => {
    expect(
      resolveLegacyPublishGate(
        { userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: [PERSONA_ID]},
        '22222222-2222-4222-8222-222222222222',
      ),
    ).toEqual({
      ok: false,
      failure: {
        status: 403,
        error: 'This API key cannot access the selected persona.',
        code: 'PERSONA_SCOPE_DENIED',
        personaId: '22222222-2222-4222-8222-222222222222',
      },
    });
  });

  it('allows a persona inside the key scope and an unrestricted key', () => {
    expect(
      resolveLegacyPublishGate(
        { userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: [PERSONA_ID]},
        PERSONA_ID,
      ),
    ).toEqual({ ok: true});
    expect(
      resolveLegacyPublishGate(
        { userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: null},
        PERSONA_ID,
      ),
    ).toEqual({ ok: true});
  });
});

describe('resolveDirectPublishGate', () => {
  const OTHER_PERSONA_ID = '22222222-2222-4222-8222-222222222222';

  function fakeSupabase(
    defaults: { persona_id: string; provider: string; provider_account_id: string }[],
    error: { message: string } | null = null,
  ) {
    const tables: Record<string, Record<string, unknown>[]> = {
      personas: [
        { id: PERSONA_ID, user_id: 'user-1' },
        { id: OTHER_PERSONA_ID, user_id: 'user-1' },
      ],
      persona_default_accounts: defaults,
    };
    return {
      from: (table: string) => {
        let rows = tables[table] ?? [];
        const builder: Record<string, unknown> = {};
        const filter = (column: string, value: unknown) => {
          rows = rows.filter((row) => {
            const cell = row[column];
            return Array.isArray(value) ? value.includes(cell) : cell === value;
          });
          return builder;
        };
        builder.select = () => builder;
        builder.eq = filter;
        builder.in = filter;
        builder.then = (resolve: (value: unknown) => void) =>
          resolve({ data: rows, error: table === 'personas' ? null : error });
        return builder;
      },
    } as never;
  }

  const scoped = { userId: 'user-1', isApiKey: true, keyId: KEY_ID, personaIds: [PERSONA_ID]};

  it('denies an approval key scoped to no persona on every publish gate', async () => {
    const emptyApproval = { ...scoped, personaIds: []};
    const failure = {
      ok: false,
      failure: { status: 403, error: 'API key has no persona permissions.', code: 'PERSONA_SCOPE_DENIED' },
    };
    await expect(resolveDirectPublishGate(fakeSupabase([]), emptyApproval, 'youtube', ['UC1'])).resolves.toEqual(failure);
    await expect(
      resolvePublishExistingGate(fakeSupabase([]), emptyApproval, null, ['youtube'], { youtube: ['UC1'] }),
    ).resolves.toEqual(failure);
  });

  it('denies a key scoped to no persona', async () => {
    await expect(
      resolveDirectPublishGate(fakeSupabase([]), { ...scoped, personaIds: [] }, 'youtube', ['UC1']),
    ).resolves.toEqual({
      ok: false,
      failure: { status: 403, error: 'API key has no persona permissions.', code: 'PERSONA_SCOPE_DENIED' },
    });
  });

  it('denies publishing to an account bound to a persona outside the scope', async () => {
    await expect(
      resolveDirectPublishGate(
        fakeSupabase([{ persona_id: OTHER_PERSONA_ID, provider: 'youtube', provider_account_id: 'UC2' }]),
        scoped,
        'youtube',
        ['UC2'],
      ),
    ).resolves.toEqual({
      ok: false,
      failure: {
        status: 403,
        error: 'API key is not scoped to the persona bound to this account.',
        code: 'PERSONA_SCOPE_DENIED',
        personaId: OTHER_PERSONA_ID,
      },
    });
  });

  it('denies a scoped key publishing to an account that no persona binds', async () => {
    await expect(resolveDirectPublishGate(fakeSupabase([]), scoped, 'youtube', ['UC3'])).resolves.toEqual({
      ok: false,
      failure: {
        status: 403,
        error: 'API key is not scoped to the persona bound to this account.',
        code: 'PERSONA_SCOPE_DENIED',
      },
    });
  });

  it('allows publishing to an account bound to a scoped persona', async () => {
    await expect(
      resolveDirectPublishGate(
        fakeSupabase([{ persona_id: PERSONA_ID, provider: 'youtube', provider_account_id: 'UC1' }]),
        scoped,
        'youtube',
        ['UC1'],
      ),
    ).resolves.toEqual({ ok: true});
  });

  it('allows an unrestricted key without reading persona bindings', async () => {
    const supabase = { from: () => { throw new Error('must not query'); } } as never;
    await expect(
      resolveDirectPublishGate(supabase, { ...scoped, personaIds: null }, 'youtube', ['UC2']),
    ).resolves.toEqual({ ok: true});
  });

  it('fails closed when persona bindings cannot be read', async () => {
    await expect(
      resolveDirectPublishGate(fakeSupabase([], { message: 'db down' }), scoped, 'youtube', ['UC1']),
    ).resolves.toEqual({
      ok: false,
      failure: { status: 500, error: 'Failed to read persona permissions.' },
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
