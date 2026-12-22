import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fakeSupabase, hasOp, opArgs, type FakeCall, type FakeResult } from '@/app/api/persona/__tests__/fake-supabase';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import {
  IdentityCardHistoryError,
  listIdentityCardVersions,
  recordIdentityCardVersion,
  rollbackIdentityCard,
} from '@/lib/persona-identity-card-history';

const USER = 'user-1';
const PERSONA = '11111111-1111-4111-8111-111111111111';
const CARD = { version: 3 as const, identity: { description: 'dark hair, brown eyes' } };
const NEXT_CARD = { version: 3 as const, identity: { description: 'short hair' } };

const state = {
  persona: { id: PERSONA } as Record<string, unknown> | null,
  card: null as unknown,
  versions: [] as Array<Record<string, unknown>>,
};

function matches(row: Record<string, unknown>, call: FakeCall): boolean {
  const eq = opArgs(call, 'eq').every((args) => row[String(args[0])] === args[1]);
  const lt = opArgs(call, 'lt').every((args) => Number(row[String(args[0])]) < Number(args[1]));
  return eq && lt;
}

function resolver(call: FakeCall): FakeResult {
  if (call.table === 'personas') {
    if (hasOp(call, 'update')) {
      const patch = opArgs(call, 'update')[0]?.[0] as Record<string, unknown>;
      if (state.persona !== null) Object.assign(state.persona, patch);
      return { data: state.persona };
    }
    return { data: state.persona };
  }
  if (call.table === 'persona_identity_card_versions') {
    if (hasOp(call, 'delete')) {
      state.versions = state.versions.filter((row) => !matches(row, call));
      return { data: null };
    }
    if (hasOp(call, 'insert')) {
      const row = opArgs(call, 'insert')[0]?.[0] as Record<string, unknown>;
      state.versions.push(row);
      return { data: row };
    }
    const rows = state.versions.filter((row) => matches(row, call));
    const single = hasOp(call, 'maybeSingle') || hasOp(call, 'single');
    if (single) return { data: rows[0] ?? null };
    return { data: [...rows].sort((a, b) => Number(b.version) - Number(a.version)) };
  }
  return { data: null };
}

function client(): SupabaseClient {
  return fakeSupabase(resolver).client as unknown as SupabaseClient;
}

beforeEach(() => {
  state.persona = { id: PERSONA };
  state.card = null;
  state.versions = [];
});

describe('persona identity card history', () => {
  it('records versions and lists them newest first', async () => {
    await recordIdentityCardVersion(client(), { userId: USER, personaId: PERSONA, card: CARD, author: 'owner' });
    await recordIdentityCardVersion(client(), { userId: USER, personaId: PERSONA, card: NEXT_CARD, author: 'agent' });
    const versions = await listIdentityCardVersions(client(), USER, PERSONA);
    expect(versions?.map((item) => item.version)).toEqual([2, 1]);
    expect(versions?.[0]?.card).toEqual(NEXT_CARD);
  });

  it('clears previous versions from history when the card is removed', async () => {
    await recordIdentityCardVersion(client(), { userId: USER, personaId: PERSONA, card: CARD, author: 'owner' });
    await recordIdentityCardVersion(client(), { userId: USER, personaId: PERSONA, card: null, author: 'owner' });
    const versions = await listIdentityCardVersions(client(), USER, PERSONA);
    expect(versions).toEqual([{ version: 2, card: null, author: 'owner', restoredFrom: null, createdAt: expect.any(String) }]);
    expect(JSON.stringify(versions)).not.toContain('dark hair');
  });

  it('rolls a version back and records restoredFrom', async () => {
    await recordIdentityCardVersion(client(), { userId: USER, personaId: PERSONA, card: CARD, author: 'owner' });
    await recordIdentityCardVersion(client(), { userId: USER, personaId: PERSONA, card: NEXT_CARD, author: 'owner' });
    const restored = await rollbackIdentityCard(client(), { userId: USER, personaId: PERSONA, version: 1 });
    expect(restored).toMatchObject({ card: CARD, restoredFrom: 1, version: 3 });
    expect(state.persona?.identity_card).toEqual(CARD);
    expect(state.versions.at(-1)).toMatchObject({ restored_from: 1, card: CARD });
  });

  it('refuses a missing or cleared version', async () => {
    await expect(rollbackIdentityCard(client(), { userId: USER, personaId: PERSONA, version: 9 })).rejects.toMatchObject({ code: 'not_found' });
    await recordIdentityCardVersion(client(), { userId: USER, personaId: PERSONA, card: null, author: 'owner' });
    await expect(rollbackIdentityCard(client(), { userId: USER, personaId: PERSONA, version: 1 })).rejects.toBeInstanceOf(IdentityCardHistoryError);
  });
});
