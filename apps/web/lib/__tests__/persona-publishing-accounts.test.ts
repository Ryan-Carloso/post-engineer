import { describe, it, expect } from 'vitest';
import {
  emptyPersonaDefaultAccounts,
  getPersonaDefaultAccounts,
  getPersonaDefaultAccountsForPersonas,
  parsePublishingAccountsField,
  prunePublishingAccounts,
  samePublishingAccounts,
  setPersonaDefaultAccounts,
  totalBoundAccounts,
} from '../persona-publishing-accounts';

type Row = Record<string, unknown>;

function makeDb(initial: Record<string, Row[]> = {}) {
  const tables: Record<string, Row[]> = {
    personas: [],
    social_accounts: [],
    persona_default_accounts: [],
    ...initial,
  };
  const db = {
    tables,
    from(table: string) {
      const rows = tables[table] ?? [];
      const query: Record<string, unknown> = {
        _filters: [] as Array<(r: Row) => boolean>,
        _select: null as null | string,
      };
      const applyFilters = () => rows.filter((r) => (query._filters as Array<(r: Row) => boolean>).every((f) => f(r)));
      const chain = {
        select(cols: string) {
          query._select = cols;
          return chain;
        },
        eq(col: string, val: unknown) {
          (query._filters as Array<(r: Row) => boolean>).push((r) => r[col] === val);
          return chain;
        },
        in(col: string, vals: unknown[]) {
          (query._filters as Array<(r: Row) => boolean>).push((r) =>
            (vals as unknown[]).includes(r[col]),
          );
          return chain;
        },
        maybeSingle() {
          const found = applyFilters()[0] ?? null;
          return Promise.resolve({ data: found, error: null });
        },
        delete() {
          const delChain = {
            eq(col: string, val: unknown) {
              (query._filters as Array<(r: Row) => boolean>).push((r) => r[col] === val);
              return delChain;
            },
            then(resolve: (v: { data: null; error: null }) => unknown) {
              const toDelete = applyFilters();
              tables[table] = rows.filter((r) => !toDelete.includes(r));
              return Promise.resolve({ data: null, error: null }).then(resolve);
            },
          };
          return delChain;
        },
        insert(newRows: Row[]) {
          tables[table] = [...rows, ...newRows];
          return Promise.resolve({ data: newRows, error: null });
        },
        then(resolve: (v: { data: Row[]; error: null }) => unknown) {
          return Promise.resolve({ data: applyFilters(), error: null }).then(resolve);
        },
      };
      return chain;
    },
  };
  return db;
}

function dbWithDeleteFailures(failures: Record<string, string>) {
  const db = baseDb();
  const realFrom = db.from.bind(db);
  const wrapped = {
    from(table: string) {
      const chain = realFrom(table) as Record<string, unknown>;
      if (table === 'persona_default_accounts') {
        chain.delete = () => {
          const filters: Record<string, unknown> = {};
          const delChain: Record<string, unknown> = {
            eq(col: string, val: unknown) {
              filters[col] = val;
              return delChain;
            },
            then(resolve: (v: { data: null; error: { message: string } | null }) => unknown) {
              const key = `${String(filters.provider)}:${String(filters.provider_account_id)}`;
              const message = failures[key];
              if (message !== undefined) {
                return Promise.resolve({ data: null, error: { message } }).then(resolve);
              }
              db.tables.persona_default_accounts = db.tables.persona_default_accounts.filter(
                (row) =>
                  !(
                    row.persona_id === filters.persona_id &&
                    row.provider === filters.provider &&
                    row.provider_account_id === filters.provider_account_id
                  ),
              );
              return Promise.resolve({ data: null, error: null }).then(resolve);
            },
          };
          return delChain;
        };
      }
      return chain;
    },
  };
  return { db, wrapped };
}

const USER = 'user-1';
const PERSONA = 'persona-1';

function baseDb() {
  return makeDb({
    personas: [{ id: PERSONA, user_id: USER }],
    social_accounts: [
      { provider: 'youtube', provider_account_id: 'UC-1', user_id: USER },
      { provider: 'bluesky', provider_account_id: 'did:plc:a', user_id: USER },
      { provider: 'bluesky', provider_account_id: 'did:plc:b', user_id: USER },
    ],
  });
}

describe('getPersonaDefaultAccounts', () => {
  it('returns every provider grouped, empty when none stored', async () => {
    const db = baseDb();
    expect(await getPersonaDefaultAccounts(db as never, PERSONA, USER)).toEqual({
      youtube: [],
      instagram: [],
      bluesky: [],
      linkedin: [],
      threads: [],
      facebook: [],
      pinterest: [],
      '3speak': [],
      fanvue: [],
      telegram: [],
      tumblr: [], ghost: [],
      wordpress: [],
      blogger: [],
      devto: [],
      mastodon: [],
      hashnode: [],
    });
  });

  it('groups stored rows per provider and drops unknown providers', async () => {
    const db = baseDb();
    db.tables.persona_default_accounts = [
      { persona_id: PERSONA, provider: 'bluesky', provider_account_id: 'did:plc:a' },
      { persona_id: PERSONA, provider: 'bluesky', provider_account_id: 'did:plc:b' },
      { persona_id: PERSONA, provider: 'youtube', provider_account_id: 'UC-1' },
      { persona_id: PERSONA, provider: 'tiktok', provider_account_id: 'tt-1' },
      { persona_id: 'other-persona', provider: 'bluesky', provider_account_id: 'did:plc:z' },
    ];
    const got = await getPersonaDefaultAccounts(db as never, PERSONA, USER);
    expect(got.bluesky).toEqual(['did:plc:a', 'did:plc:b']);
    expect(got.youtube).toEqual(['UC-1']);
    expect(got.instagram).toEqual([]);
    expect(got.linkedin).toEqual([]);
  });

  it('rejects a persona that belongs to another user', async () => {
    const db = baseDb();
    db.tables.persona_default_accounts = [
      { persona_id: PERSONA, provider: 'youtube', provider_account_id: 'UC-victim' },
    ];
    await expect(getPersonaDefaultAccounts(db as never, PERSONA, 'other-user')).rejects.toMatchObject({
      code: 'PERSONA_NOT_FOUND',
    });
  });

  it('throws when the persona ownership lookup returns an error', async () => {
    const chain = {
      select() {
        return chain;
      },
      eq() {
        return chain;
      },
      maybeSingle: async () => ({ data: null, error: { message: 'connection reset' } }),
    };
    const db = { from: () => chain };
    await expect(getPersonaDefaultAccounts(db as never, PERSONA, USER)).rejects.toThrow(
      'Failed to load persona: connection reset',
    );
  });
});

describe('getPersonaDefaultAccountsForPersonas', () => {
  it('returns an empty map for no personas', async () => {
    const db = baseDb();
    const got = await getPersonaDefaultAccountsForPersonas(db as never, []);
    expect(got.size).toBe(0);
  });

  it('groups stored rows per persona and pre-seeds every requested id', async () => {
    const db = baseDb();
    db.tables.persona_default_accounts = [
      { persona_id: PERSONA, provider: 'bluesky', provider_account_id: 'did:plc:a' },
      { persona_id: PERSONA, provider: 'youtube', provider_account_id: 'UC-1' },
      { persona_id: 'persona-2', provider: 'bluesky', provider_account_id: 'did:plc:b' },
      { persona_id: 'persona-2', provider: 'tiktok', provider_account_id: 'tt-1' },
      { persona_id: 'other-persona', provider: 'bluesky', provider_account_id: 'did:plc:z' },
      { persona_id: PERSONA, provider: 'bluesky', provider_account_id: '' },
    ];
    const got = await getPersonaDefaultAccountsForPersonas(db as never, [PERSONA, 'persona-2', 'persona-3']);
    expect(got.get(PERSONA)?.bluesky).toEqual(['did:plc:a']);
    expect(got.get(PERSONA)?.youtube).toEqual(['UC-1']);
    expect(got.get('persona-2')?.bluesky).toEqual(['did:plc:b']);
    expect(got.get('persona-2')?.youtube).toEqual([]);
    expect(got.get('persona-3')).toEqual(emptyPersonaDefaultAccounts());
    expect([...got.keys()]).toEqual([PERSONA, 'persona-2', 'persona-3']);
  });
});

describe('setPersonaDefaultAccounts', () => {
  it('writes the full set and returns the new state', async () => {
    const db = baseDb();
    const got = await setPersonaDefaultAccounts({
      supabase: db as never,
      userId: USER,
      personaId: PERSONA,
      accounts: { bluesky: ['did:plc:a', 'did:plc:b'], youtube: ['UC-1'] },
    });
    expect(got.bluesky).toEqual(['did:plc:a', 'did:plc:b']);
    expect(got.youtube).toEqual(['UC-1']);
    expect(db.tables.persona_default_accounts).toHaveLength(3);
  });

  it('replaces the previous set (delete-then-insert)', async () => {
    const db = baseDb();
    db.tables.persona_default_accounts = [
      { persona_id: PERSONA, provider: 'youtube', provider_account_id: 'UC-1' },
    ];
    await setPersonaDefaultAccounts({
      supabase: db as never,
      userId: USER,
      personaId: PERSONA,
      accounts: { bluesky: ['did:plc:a'] },
    });
    expect(db.tables.persona_default_accounts).toEqual([
      { persona_id: PERSONA, provider: 'bluesky', provider_account_id: 'did:plc:a' },
    ]);
  });

  it('keeps the previous binding when inserting the new one fails', async () => {
    const db = baseDb();
    db.tables.persona_default_accounts = [
      { persona_id: PERSONA, provider: 'youtube', provider_account_id: 'UC-1' },
    ];
    const realFrom = db.from.bind(db);
    const failingDb = {
      from(table: string) {
        const chain = realFrom(table) as Record<string, unknown>;
        if (table === 'persona_default_accounts') {
          chain.insert = () => Promise.resolve({ data: null, error: { message: 'insert down' } });
        }
        return chain;
      },
    };
    await expect(
      setPersonaDefaultAccounts({
        supabase: failingDb as never,
        userId: USER,
        personaId: PERSONA,
        accounts: { bluesky: ['did:plc:a'] },
      }),
    ).rejects.toThrow('Failed to save persona default accounts: insert down');
    expect(db.tables.persona_default_accounts).toEqual([
      { persona_id: PERSONA, provider: 'youtube', provider_account_id: 'UC-1' },
    ]);
  });

  it('dedupes and trims ids, drops empties', async () => {
    const db = baseDb();
    const got = await setPersonaDefaultAccounts({
      supabase: db as never,
      userId: USER,
      personaId: PERSONA,
      accounts: { bluesky: ['did:plc:a', ' did:plc:a ', ''] },
    });
    expect(got.bluesky).toEqual(['did:plc:a']);
  });

  it('rejects a persona that does not belong to the user', async () => {
    const db = baseDb();
    await expect(
      setPersonaDefaultAccounts({
        supabase: db as never,
        userId: 'intruder',
        personaId: PERSONA,
        accounts: { bluesky: ['did:plc:a'] },
      })
    ).rejects.toMatchObject({ code: 'PERSONA_NOT_FOUND' });
    expect(db.tables.persona_default_accounts).toHaveLength(0);
  });

  it('rejects unknown providers', async () => {
    const db = baseDb();
    await expect(
      setPersonaDefaultAccounts({
        supabase: db as never,
        userId: USER,
        personaId: PERSONA,
        accounts: { tiktok: ['tt-1'] },
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('rejects account ids the user has not connected', async () => {
    const db = baseDb();
    await expect(
      setPersonaDefaultAccounts({
        supabase: db as never,
        userId: USER,
        personaId: PERSONA,
        accounts: { youtube: ['UC-evil'] },
      })
    ).rejects.toMatchObject({ code: 'INVALID_PROVIDER_ACCOUNT' });
    expect(db.tables.persona_default_accounts).toHaveLength(0);
  });

  it('rejects a non-array provider value', async () => {
    const db = baseDb();
    await expect(
      setPersonaDefaultAccounts({
        supabase: db as never,
        userId: USER,
        personaId: PERSONA,
        accounts: { bluesky: 'did:plc:a' as unknown as string[] },
      })
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });
});

describe('setPersonaDefaultAccounts — removal failure rolls back the additions', () => {
  it('removes the newly added rows and reports only the removal error when the rollback succeeds', async () => {
    const { db, wrapped } = dbWithDeleteFailures({ 'youtube:UC-1': 'delete down' });
    db.tables.persona_default_accounts = [
      { persona_id: PERSONA, provider: 'youtube', provider_account_id: 'UC-1' },
    ];

    const error = await setPersonaDefaultAccounts({
      supabase: wrapped as never,
      userId: USER,
      personaId: PERSONA,
      accounts: { bluesky: ['did:plc:a'] },
    }).then(
      () => null,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('Failed to replace persona default accounts: delete down');
    expect(db.tables.persona_default_accounts).toEqual([
      { persona_id: PERSONA, provider: 'youtube', provider_account_id: 'UC-1' },
    ]);
  });

  it('names the rollback failure in the thrown error when an added row cannot be removed either', async () => {
    const { db, wrapped } = dbWithDeleteFailures({
      'youtube:UC-1': 'delete down',
      'bluesky:did:plc:a': 'rollback down',
    });
    db.tables.persona_default_accounts = [
      { persona_id: PERSONA, provider: 'youtube', provider_account_id: 'UC-1' },
    ];

    const error = await setPersonaDefaultAccounts({
      supabase: wrapped as never,
      userId: USER,
      personaId: PERSONA,
      accounts: { bluesky: ['did:plc:a'] },
    }).then(
      () => null,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Failed to replace persona default accounts: delete down; rollback failed: rollback down',
    );
    expect(db.tables.persona_default_accounts).toEqual([
      { persona_id: PERSONA, provider: 'youtube', provider_account_id: 'UC-1' },
      { persona_id: PERSONA, provider: 'bluesky', provider_account_id: 'did:plc:a' },
    ]);
  });

  it('keeps rolling back the remaining additions after one rollback delete fails', async () => {
    const { db, wrapped } = dbWithDeleteFailures({
      'youtube:UC-1': 'delete down',
      'bluesky:did:plc:a': 'rollback a down',
    });
    db.tables.persona_default_accounts = [
      { persona_id: PERSONA, provider: 'youtube', provider_account_id: 'UC-1' },
    ];

    const error = await setPersonaDefaultAccounts({
      supabase: wrapped as never,
      userId: USER,
      personaId: PERSONA,
      accounts: { bluesky: ['did:plc:a', 'did:plc:b'] },
    }).then(
      () => null,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Failed to replace persona default accounts: delete down; rollback failed: rollback a down',
    );
    expect(db.tables.persona_default_accounts).toEqual([
      { persona_id: PERSONA, provider: 'youtube', provider_account_id: 'UC-1' },
      { persona_id: PERSONA, provider: 'bluesky', provider_account_id: 'did:plc:a' },
    ]);
  });
});

describe('emptyPersonaDefaultAccounts', () => {
  it('returns a fresh empty record per provider', () => {
    expect(emptyPersonaDefaultAccounts()).toEqual({
      youtube: [],
      instagram: [],
      bluesky: [],
      linkedin: [],
      threads: [],
      facebook: [],
      pinterest: [],
      '3speak': [],
      fanvue: [],
      telegram: [],
      tumblr: [], ghost: [],
      wordpress: [],
      blogger: [],
      devto: [],
      mastodon: [],
      hashnode: [],
    });
  });
});

describe('setPersonaDefaultAccounts — a persona must keep at least one bound account (issue #572)', () => {
  it('rejects an empty map and writes nothing', async () => {
    const db = baseDb();
    await expect(
      setPersonaDefaultAccounts({
        supabase: db as never,
        userId: USER,
        personaId: PERSONA,
        accounts: {},
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(db.tables.persona_default_accounts).toHaveLength(0);
  });

  it('rejects providers that are all empty and keeps the previous binding', async () => {
    const db = baseDb();
    db.tables.persona_default_accounts = [
      { persona_id: PERSONA, provider: 'youtube', provider_account_id: 'UC-1' },
    ];
    await expect(
      setPersonaDefaultAccounts({
        supabase: db as never,
        userId: USER,
        personaId: PERSONA,
        accounts: { youtube: [], bluesky: [] },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(db.tables.persona_default_accounts).toHaveLength(1);
  });
});

describe('totalBoundAccounts', () => {
  it('counts ids across providers', () => {
    expect(totalBoundAccounts(emptyPersonaDefaultAccounts())).toBe(0);
    expect(
      totalBoundAccounts({
        ...emptyPersonaDefaultAccounts(),
        youtube: ['UC-1'],
        bluesky: ['did:plc:a', 'did:plc:b'],
      }),
    ).toBe(3);
  });
});

describe('samePublishingAccounts', () => {
  it('ignores id order within a provider', () => {
    const a = { ...emptyPersonaDefaultAccounts(), youtube: ['UC-1', 'UC-2'] };
    const b = { ...emptyPersonaDefaultAccounts(), youtube: ['UC-2', 'UC-1'] };
    expect(samePublishingAccounts(a, b)).toBe(true);
  });

  it('differs when any provider gains or loses an id', () => {
    const base = { ...emptyPersonaDefaultAccounts(), youtube: ['UC-1'] };
    expect(samePublishingAccounts(base, { ...emptyPersonaDefaultAccounts(), youtube: ['UC-1', 'UC-2'] })).toBe(false);
    expect(samePublishingAccounts(base, { ...emptyPersonaDefaultAccounts(), youtube: [], instagram: ['ig-1'] })).toBe(false);
  });
});

describe('prunePublishingAccounts', () => {
  it('drops ids absent from the connected lists', () => {
    const accounts = { ...emptyPersonaDefaultAccounts(), youtube: ['UC-1', 'UC-gone'], instagram: ['ig-1'] };
    expect(prunePublishingAccounts(accounts, { youtube: ['UC-1'], instagram: ['ig-1'] })).toEqual({
      ...emptyPersonaDefaultAccounts(),
      youtube: ['UC-1'],
      instagram: ['ig-1'],
    });
  });

  it('keeps providers whose connected list is unknown', () => {
    const accounts = { ...emptyPersonaDefaultAccounts(), youtube: ['UC-1'], hashnode: ['pub-1'] };
    expect(prunePublishingAccounts(accounts, { youtube: ['UC-1'] })).toEqual(accounts);
  });

  it('empties a provider whose connected list resolved to none', () => {
    const accounts = { ...emptyPersonaDefaultAccounts(), youtube: ['UC-1'] };
    expect(prunePublishingAccounts(accounts, { youtube: [] })).toEqual(emptyPersonaDefaultAccounts());
  });
});

describe('parsePublishingAccountsField — the create-persona form field (issue #572)', () => {
  it('parses a valid JSON map and normalizes it', () => {
    expect(
      parsePublishingAccountsField(JSON.stringify({ youtube: ['UC-1', ' UC-1 '], bluesky: ['did:plc:a'] })),
    ).toEqual({
      ok: true,
      accounts: { ...emptyPersonaDefaultAccounts(), youtube: ['UC-1'], bluesky: ['did:plc:a'] },
    });
  });

  it('rejects a missing field', () => {
    expect(parsePublishingAccountsField(null).ok).toBe(false);
  });

  it('rejects malformed JSON', () => {
    expect(parsePublishingAccountsField('{not json').ok).toBe(false);
  });

  it('rejects a non-object payload', () => {
    expect(parsePublishingAccountsField(JSON.stringify(['UC-1'])).ok).toBe(false);
  });

  it('rejects an unknown provider', () => {
    expect(parsePublishingAccountsField(JSON.stringify({ tiktok: ['tt-1'] })).ok).toBe(false);
  });

  it('rejects a non-array provider value', () => {
    expect(parsePublishingAccountsField(JSON.stringify({ youtube: 'UC-1' })).ok).toBe(false);
  });

  it('rejects a total of zero accounts', () => {
    const parsed = parsePublishingAccountsField(JSON.stringify({ youtube: [], bluesky: [] }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toMatch(/at least one/i);
    }
  });
});
