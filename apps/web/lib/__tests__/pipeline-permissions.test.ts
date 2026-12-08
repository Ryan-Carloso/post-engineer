import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import {
  approvalModeForGrants,
  grantIsAutomatic,
  grantsFromRows,
  isPersonaUuid,
  isUuid,
  loadKeyGrants,
  missingScope,
  parsePersonaGrants,
  replaceKeyGrants,
  type PersonaGrant,
} from '@/lib/pipeline-permissions';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { logger } from '@/lib/logger';

const PERSONA_A = '11111111-1111-4111-8111-111111111111';
const PERSONA_B = '22222222-2222-4222-8222-222222222222';

describe('isUuid', () => {
  it('accepts a lowercase uuid', () => {
    expect(isUuid('11111111-1111-4111-8111-111111111111')).toBe(true);
  });

  it('accepts an uppercase uuid', () => {
    expect(isUuid('AAAAAAAA-1111-4111-8111-111111111111')).toBe(true);
  });

  it('rejects a non-uuid string', () => {
    expect(isUuid('not-a-uuid')).toBe(false);
    expect(isUuid('')).toBe(false);
  });
});

describe('isPersonaUuid', () => {
  it('validates a persona id with the same uuid shape', () => {
    expect(isPersonaUuid('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isPersonaUuid('persona-1')).toBe(false);
  });
});

describe('missingScope', () => {
  it('denies when no grants are known', () => {
    expect(missingScope(null, '11111111-1111-4111-8111-111111111111', 'publish')).toBe(true);
  });

  it('denies when the persona has no grant', () => {
    expect(missingScope([], '11111111-1111-4111-8111-111111111111', 'publish')).toBe(true);
  });

  it('denies when the grant lacks the scope', () => {
    expect(
      missingScope([{ personaId: '11111111-1111-4111-8111-111111111111', scopes: ['scripts:create'], requiresApproval: true }], '11111111-1111-4111-8111-111111111111', 'publish'),
    ).toBe(true);
  });

  it('allows when the grant holds the scope', () => {
    expect(
      missingScope([{ personaId: '11111111-1111-4111-8111-111111111111', scopes: ['publish'], requiresApproval: true }], '11111111-1111-4111-8111-111111111111', 'publish'),
    ).toBe(false);
  });
});


describe('parsePersonaGrants', () => {
  it.each([
    ['a non-array value', 'nope', 'personas must be an array of persona grants.'],
    ['a null value', null, 'personas must be an array of persona grants.'],
    ['a null grant', [null], 'Each persona grant must be an object.'],
    ['a string grant', ['x'], 'Each persona grant must be an object.'],
    ['an array grant', [[]], 'Each persona grant must be an object.'],
    ['a non-uuid persona id', [{ personaId: 'nope', scopes: [] }], 'personaId must be a persona id.'],
    ['a missing persona id', [{ scopes: [] }], 'personaId must be a persona id.'],
    ['a repeated persona id', [{ personaId: PERSONA_A, scopes: [], requiresApproval: true }, { personaId: PERSONA_A, scopes: [], requiresApproval: true }], 'personaId is repeated.'],
    ['a non-array scopes field', [{ personaId: PERSONA_A, scopes: 'publish' }], 'scopes must be an array.'],
    ['an unknown scope', [{ personaId: PERSONA_A, scopes: ['fly'], requiresApproval: true }], 'scopes contain an unknown permission.'],
    ['a missing requiresApproval', [{ personaId: PERSONA_A, scopes: [] }], 'requiresApproval must be a boolean.'],
    ['a non-boolean requiresApproval', [{ personaId: PERSONA_A, scopes: [], requiresApproval: 'yes' }], 'requiresApproval must be a boolean.'],
  ])('rejects %s', (_label, value, error) => {
    expect(parsePersonaGrants(value)).toEqual({ ok: false, error });
  });

  it('normalizes scope order and dedupes repeated scopes', () => {
    expect(
      parsePersonaGrants([
        { personaId: PERSONA_A, scopes: ['publish', 'scripts:create', 'publish'], requiresApproval: true },
        { personaId: PERSONA_B, scopes: [], requiresApproval: false },
      ]),
    ).toEqual({
      ok: true,
      grants: [
        { personaId: PERSONA_A, scopes: ['scripts:create', 'publish'], requiresApproval: true },
        { personaId: PERSONA_B, scopes: [], requiresApproval: false },
      ],
    });
  });

  it('accepts an empty grants array', () => {
    expect(parsePersonaGrants([])).toEqual({ ok: true, grants: [] });
  });
});

describe('grantsFromRows', () => {
  it('groups rows by key and drops non-string scopes', () => {
    const rows = [
      { api_key_id: 'key-1', persona_id: PERSONA_A, scopes: ['publish', 42, 'approve'], requires_approval: true },
      { api_key_id: 'key-1', persona_id: PERSONA_B, scopes: ['schedule'], requires_approval: false },
      { api_key_id: 'key-2', persona_id: PERSONA_A, scopes: ['scripts:create'], requires_approval: true },
    ];
    expect(grantsFromRows(rows as never)).toEqual(
      new Map([
        ['key-1', [
          { personaId: PERSONA_A, scopes: ['approve', 'publish'], requiresApproval: true },
          { personaId: PERSONA_B, scopes: ['schedule'], requiresApproval: false },
        ]],
        ['key-2', [{ personaId: PERSONA_A, scopes: ['scripts:create'], requiresApproval: true }]],
      ]),
    );
  });

  it('treats a non-array scopes value as no scopes', () => {
    expect(grantsFromRows([{ api_key_id: 'key-1', persona_id: PERSONA_A, scopes: 'publish', requires_approval: true } as never])).toEqual(
      new Map([['key-1', [{ personaId: PERSONA_A, scopes: [], requiresApproval: true }]]]),
    );
  });
});

describe('approvalModeForGrants', () => {
  it('is approval for no grants', () => {
    expect(approvalModeForGrants([])).toBe('approval');
  });

  it('follows requiresApproval only, never the publish scope', () => {
    expect(
      approvalModeForGrants([
        { personaId: PERSONA_A, scopes: ['schedule', 'publish'], requiresApproval: false },
        { personaId: PERSONA_B, scopes: ['approve', 'publish'], requiresApproval: false },
      ]),
    ).toBe('yolo');
    expect(
      approvalModeForGrants([
        { personaId: PERSONA_A, scopes: ['schedule', 'publish'], requiresApproval: true },
      ]),
    ).toBe('approval');
    expect(
      approvalModeForGrants([
        { personaId: PERSONA_A, scopes: ['schedule'], requiresApproval: false },
      ]),
    ).toBe('yolo');
  });
});

describe('grantIsAutomatic', () => {
  it('is automatic only when approval is not required', () => {
    expect(grantIsAutomatic({ personaId: PERSONA_A, scopes: ['approve', 'publish'], requiresApproval: true })).toBe(false);
    expect(grantIsAutomatic({ personaId: PERSONA_A, scopes: ['schedule'], requiresApproval: false })).toBe(true);
  });
});

interface PermissionFake {
  rows?: { api_key_id: string; persona_id: string; scopes: string[]; requires_approval: boolean }[];
  selectError?: unknown;
  deleteError?: unknown;
  insertError?: unknown;
}

function permissionSupabase(fake: PermissionFake = {}) {
  const selectEq = vi.fn(async () => ({ data: fake.rows ?? [], error: fake.selectError ?? null }));
  const deleteEq = vi.fn(async () => ({ error: fake.deleteError ?? null }));
  const insertFn = vi.fn(async () => ({ error: fake.insertError ?? null }));
  const supabase = {
    from: (table: string) => {
      if (table !== 'api_key_persona_permissions') throw new Error(`unexpected table ${table}`);
      return {
        select: () => ({ eq: selectEq }),
        delete: () => ({ eq: deleteEq }),
        insert: insertFn,
      };
    },
  };
  return { supabase: supabase as unknown as SupabaseClient, selectEq, deleteEq, insertFn };
}

describe('loadKeyGrants', () => {
  it('returns null grants with the error when the query fails', async () => {
    const failure = { message: 'db down' };
    const { supabase } = permissionSupabase({ selectError: failure });
    expect(await loadKeyGrants(supabase, 'key-1')).toEqual({ grants: null, error: failure });
  });

  it('returns empty grants when the key has no rows', async () => {
    const { supabase } = permissionSupabase({ rows: [] });
    expect(await loadKeyGrants(supabase, 'key-1')).toEqual({ grants: [], error: null });
  });

  it('returns the grants for the requested key only', async () => {
    const { supabase, selectEq } = permissionSupabase({
      rows: [
        { api_key_id: 'key-1', persona_id: PERSONA_A, scopes: ['publish'], requires_approval: true },
        { api_key_id: 'key-2', persona_id: PERSONA_A, scopes: ['schedule'], requires_approval: false },
      ],
    });
    expect(await loadKeyGrants(supabase, 'key-1')).toEqual({
      grants: [{ personaId: PERSONA_A, scopes: ['publish'], requiresApproval: true }],
      error: null,
    });
    expect(selectEq).toHaveBeenCalledWith('api_key_id', 'key-1');
  });
});

describe('replaceKeyGrants', () => {
  const grants: PersonaGrant[] = [{ personaId: PERSONA_A, scopes: ['scripts:create', 'publish'], requiresApproval: true }];

  it('returns the delete error and never inserts', async () => {
    const failure = { message: 'db down' };
    const { supabase, deleteEq, insertFn } = permissionSupabase({ deleteError: failure });
    expect(await replaceKeyGrants(supabase, 'key-1', grants)).toBe(failure);
    expect(deleteEq).toHaveBeenCalledWith('api_key_id', 'key-1');
    expect(insertFn).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith('[api-key-permissions] delete failed', failure);
  });

  it('skips the insert when the grants list is empty', async () => {
    const { supabase, insertFn } = permissionSupabase();
    expect(await replaceKeyGrants(supabase, 'key-1', [])).toBeNull();
    expect(insertFn).not.toHaveBeenCalled();
  });

  it('returns the insert error and logs it', async () => {
    const failure = { message: 'db down' };
    const { supabase, insertFn } = permissionSupabase({ insertError: failure });
    expect(await replaceKeyGrants(supabase, 'key-1', grants)).toBe(failure);
    expect(insertFn).toHaveBeenCalledWith([
      { api_key_id: 'key-1', persona_id: PERSONA_A, scopes: ['scripts:create', 'publish'], requires_approval: true },
    ]);
    expect(logger.error).toHaveBeenCalledWith('[api-key-permissions] insert failed', failure);
  });

  it('replaces the rows and returns null on success', async () => {
    const { supabase, deleteEq, insertFn } = permissionSupabase();
    expect(await replaceKeyGrants(supabase, 'key-1', grants)).toBeNull();
    expect(deleteEq).toHaveBeenCalledWith('api_key_id', 'key-1');
    expect(insertFn).toHaveBeenCalledWith([
      { api_key_id: 'key-1', persona_id: PERSONA_A, scopes: ['scripts:create', 'publish'], requires_approval: true },
    ]);
  });
});
