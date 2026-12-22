import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fakeSupabase, hasOp, opArgs, type FakeCall, type FakeResult } from '@/app/api/persona/__tests__/fake-supabase';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { logger } from '@/lib/logger';
import {
  IdentityCardHistoryError,
  listIdentityCardVersions,
  recordIdentityCardVersion,
  rollbackIdentityCard,
} from '@/lib/persona-identity-card-history';

const USER = 'user-1';
const PERSONA = '11111111-1111-4111-8111-111111111111';
const CARD = { version: 3 as const, identity: { description: 'dark hair, brown eyes' } };
const COLUMNS = 'version, card, author, restored_from, created_at';

function versionRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 2,
    card: CARD,
    author: 'agent',
    restored_from: 1,
    created_at: '2026-12-20T10:00:00.000Z',
    ...overrides,
  };
}

let handler: (call: FakeCall) => FakeResult = (_call: FakeCall) => ({ data: null });

function client() {
  const fake = fakeSupabase((call) => handler(call));
  return { supabase: fake.client as unknown as SupabaseClient, calls: fake.calls };
}

async function failureOf(promise: Promise<unknown>): Promise<IdentityCardHistoryError> {
  const failure = await promise.catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(IdentityCardHistoryError);
  return failure as IdentityCardHistoryError;
}

beforeEach(() => {
  vi.clearAllMocks();
  handler = (_call: FakeCall) => ({ data: null });
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
});

describe('listIdentityCardVersions failures', () => {
  it('returns null without reading versions when the persona is missing', async () => {
    const { supabase, calls } = client();
    await expect(listIdentityCardVersions(supabase, USER, PERSONA)).resolves.toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.table).toBe('personas');
    expect(opArgs(calls[0]!, 'eq')).toEqual([
      ['id', PERSONA],
      ['user_id', USER],
    ]);
  });

  it('maps persona lookup and history read errors to storage errors with the message', async () => {
    handler = () => ({ data: null, error: { code: 'XX000', message: 'lookup boom' } });
    const lookup = await failureOf(listIdentityCardVersions(client().supabase, USER, PERSONA));
    expect(lookup.code).toBe('storage');
    expect(lookup.message).toBe('persona lookup failed: lookup boom');

    handler = (call) =>
      call.table === 'personas'
        ? { data: { id: PERSONA } }
        : { data: null, error: { code: 'XX000', message: 'read boom' } };
    const read = await failureOf(listIdentityCardVersions(client().supabase, USER, PERSONA));
    expect(read.code).toBe('storage');
    expect(read.message).toBe('identity card history read failed: read boom');
  });

  it('rejects a non-array history, a malformed row and an invalid stored card', async () => {
    const withVersions = (data: unknown) => (call: FakeCall): FakeResult =>
      call.table === 'personas' ? { data: { id: PERSONA } } : { data };

    handler = withVersions({ version: 1 });
    expect((await failureOf(listIdentityCardVersions(client().supabase, USER, PERSONA))).message).toBe(
      'identity card history returned an unexpected shape',
    );

    handler = withVersions([versionRow({ author: 'nobody' })]);
    expect((await failureOf(listIdentityCardVersions(client().supabase, USER, PERSONA))).message).toBe(
      'identity card history returned an unexpected shape',
    );

    handler = withVersions([versionRow({ card: { version: 9 } })]);
    const invalid = await failureOf(listIdentityCardVersions(client().supabase, USER, PERSONA));
    expect(invalid.code).toBe('storage');
    expect(invalid.message).toBe('a stored identity card version is invalid');
  });

  it('selects the history columns scoped to persona and owner, newest first', async () => {
    handler = (call) => (call.table === 'personas' ? { data: { id: PERSONA } } : { data: [versionRow()] });
    const { supabase, calls } = client();
    await expect(listIdentityCardVersions(supabase, USER, PERSONA)).resolves.toEqual([
      { version: 2, card: CARD, author: 'agent', restoredFrom: 1, createdAt: '2026-12-20T10:00:00.000Z' },
    ]);
    expect(opArgs(calls[1]!, 'select')).toEqual([[COLUMNS]]);
    expect(opArgs(calls[1]!, 'eq')).toEqual([
      ['persona_id', PERSONA],
      ['user_id', USER],
    ]);
    expect(opArgs(calls[1]!, 'order')).toEqual([['version', { ascending: false }]]);
  });
});

describe('recordIdentityCardVersion failures and numbering', () => {
  it('numbers the next version one past the highest existing version, gaps included', async () => {
    handler = (call) => (hasOp(call, 'insert') ? { data: null } : { data: [{ version: 2 }, { version: 5 }] });
    const { supabase, calls } = client();
    await expect(
      recordIdentityCardVersion(supabase, {
        userId: USER,
        personaId: PERSONA,
        card: CARD,
        author: 'agent',
        restoredFrom: 2,
      }),
    ).resolves.toBe(6);
    const insert = calls.find((call) => hasOp(call, 'insert'));
    expect(opArgs(insert!, 'insert')).toEqual([
      [
        {
          persona_id: PERSONA,
          user_id: USER,
          version: 6,
          card: CARD,
          author: 'agent',
          restored_from: 2,
          created_at: '2026-12-21T12:00:00.000Z',
        },
      ],
    ]);
    expect(calls.some((call) => hasOp(call, 'delete'))).toBe(false);
  });

  it('starts at version 1 with a null restoredFrom when no history exists', async () => {
    handler = (call) => (hasOp(call, 'insert') ? { data: null } : { data: [] });
    const { supabase, calls } = client();
    await expect(
      recordIdentityCardVersion(supabase, { userId: USER, personaId: PERSONA, card: CARD, author: 'owner' }),
    ).resolves.toBe(1);
    const inserted = opArgs(calls.find((call) => hasOp(call, 'insert'))!, 'insert')[0]?.[0] as Record<string, unknown>;
    expect(inserted.version).toBe(1);
    expect(inserted.restored_from).toBeNull();
  });

  it('inserts the clear marker before purging older scoped history', async () => {
    handler = (call) => (hasOp(call, 'select') ? { data: [{ version: 3 }] } : { data: null });
    const { supabase, calls } = client();
    await expect(
      recordIdentityCardVersion(supabase, { userId: USER, personaId: PERSONA, card: null, author: 'owner' }),
    ).resolves.toBe(4);
    const insertIndex = calls.findIndex((call) => hasOp(call, 'insert'));
    const purgeIndex = calls.findIndex((call) => hasOp(call, 'delete'));
    expect(insertIndex).toBeGreaterThanOrEqual(0);
    expect(purgeIndex).toBeGreaterThan(insertIndex);
    const purge = calls[purgeIndex];
    expect(opArgs(purge!, 'eq')).toEqual([
      ['persona_id', PERSONA],
      ['user_id', USER],
    ]);
    expect(opArgs(purge!, 'lt')).toEqual([['version', 4]]);
    const inserted = opArgs(calls[insertIndex]!, 'insert')[0]?.[0] as Record<string, unknown>;
    expect(inserted.version).toBe(4);
    expect(inserted.card).toBeNull();
  });

  it('issues no purge when inserting the clear marker fails, leaving history intact', async () => {
    handler = (call) => {
      if (hasOp(call, 'insert')) return { data: null, error: { code: 'XX000', message: 'marker boom' } };
      if (hasOp(call, 'select')) return { data: [{ version: 3 }] };
      return { data: null };
    };
    const { supabase, calls } = client();
    const failure = await failureOf(
      recordIdentityCardVersion(supabase, { userId: USER, personaId: PERSONA, card: null, author: 'owner' }),
    );
    expect(failure.code).toBe('storage');
    expect(failure.message).toBe('identity card history insert failed: marker boom');
    expect(calls.filter((call) => hasOp(call, 'insert'))).toHaveLength(1);
    expect(calls.some((call) => hasOp(call, 'delete'))).toBe(false);
  });

  it('throws when purging older history fails after the clear marker is recorded', async () => {
    handler = (call) => {
      if (hasOp(call, 'delete')) return { data: null, error: { code: 'XX000', message: 'purge boom' } };
      if (hasOp(call, 'select')) return { data: [{ version: 3 }] };
      return { data: null };
    };
    const { supabase, calls } = client();
    const failure = await failureOf(
      recordIdentityCardVersion(supabase, { userId: USER, personaId: PERSONA, card: null, author: 'owner' }),
    );
    expect(failure.code).toBe('purge_failed');
    expect(failure.message).toBe('identity card history purge failed: purge boom');
    const insertIndex = calls.findIndex((call) => hasOp(call, 'insert'));
    const purgeIndex = calls.findIndex((call) => hasOp(call, 'delete'));
    expect(insertIndex).toBeGreaterThanOrEqual(0);
    expect(purgeIndex).toBeGreaterThan(insertIndex);
  });

  it('maps max-version read, purge and insert errors to storage errors', async () => {
    handler = () => ({ data: null, error: { code: 'XX000', message: 'max boom' } });
    const max = await failureOf(
      recordIdentityCardVersion(client().supabase, { userId: USER, personaId: PERSONA, card: CARD, author: 'owner' }),
    );
    expect(max.message).toBe('identity card history read failed: max boom');

    handler = () => ({ data: [{ version: 0 }] });
    const shape = await failureOf(
      recordIdentityCardVersion(client().supabase, { userId: USER, personaId: PERSONA, card: CARD, author: 'owner' }),
    );
    expect(shape.message).toBe('identity card history returned an unexpected shape');

    handler = (call) => {
      if (hasOp(call, 'delete')) return { data: null, error: { code: 'XX000', message: 'purge boom' } };
      return { data: [{ version: 1 }] };
    };
    const purge = await failureOf(
      recordIdentityCardVersion(client().supabase, { userId: USER, personaId: PERSONA, card: null, author: 'owner' }),
    );
    expect(purge.code).toBe('purge_failed');
    expect(purge.message).toBe('identity card history purge failed: purge boom');

    handler = (call) =>
      hasOp(call, 'insert')
        ? { data: null, error: { code: 'XX000', message: 'insert boom' } }
        : { data: [{ version: 1 }] };
    const insert = await failureOf(
      recordIdentityCardVersion(client().supabase, { userId: USER, personaId: PERSONA, card: CARD, author: 'owner' }),
    );
    expect(insert.code).toBe('storage');
    expect(insert.message).toBe('identity card history insert failed: insert boom');
  });

  it('retries a version collision, re-reading the max, and succeeds at the next version', async () => {
    let selects = 0;
    let inserts = 0;
    handler = (call) => {
      if (hasOp(call, 'insert')) {
        inserts += 1;
        return inserts === 1 ? { data: null, error: { code: '23505', message: 'duplicate key' } } : { data: null };
      }
      selects += 1;
      return { data: [{ version: selects === 1 ? 5 : 6 }] };
    };
    const { supabase, calls } = client();
    await expect(
      recordIdentityCardVersion(supabase, { userId: USER, personaId: PERSONA, card: CARD, author: 'owner' }),
    ).resolves.toBe(7);
    const insertedVersions = calls
      .filter((call) => hasOp(call, 'insert'))
      .map((call) => (opArgs(call, 'insert')[0]?.[0] as Record<string, unknown>).version);
    expect(insertedVersions).toEqual([6, 7]);
    expect(selects).toBe(2);
  });

  it('throws storage after three version collisions and never purges without a clear marker', async () => {
    let selects = 0;
    handler = (call) => {
      if (hasOp(call, 'insert')) return { data: null, error: { code: '23505', message: 'duplicate key' } };
      if (hasOp(call, 'delete')) return { data: null };
      selects += 1;
      return { data: [{ version: 4 + selects }] };
    };
    const { supabase, calls } = client();
    const failure = await failureOf(
      recordIdentityCardVersion(supabase, { userId: USER, personaId: PERSONA, card: null, author: 'owner' }),
    );
    expect(failure.code).toBe('storage');
    expect(failure.message).toBe('identity card history insert failed: duplicate key');
    const insertedVersions = calls
      .filter((call) => hasOp(call, 'insert'))
      .map((call) => (opArgs(call, 'insert')[0]?.[0] as Record<string, unknown>).version);
    expect(insertedVersions).toEqual([6, 7, 8]);
    expect(calls.some((call) => hasOp(call, 'delete'))).toBe(false);
  });

  it('purges below the final clear-marker version only after a retried insert lands', async () => {
    let selects = 0;
    let inserts = 0;
    handler = (call) => {
      if (hasOp(call, 'insert')) {
        inserts += 1;
        return inserts === 1 ? { data: null, error: { code: '23505', message: 'duplicate key' } } : { data: null };
      }
      if (hasOp(call, 'delete')) return { data: null };
      selects += 1;
      return { data: [{ version: selects === 1 ? 3 : 4 }] };
    };
    const { supabase, calls } = client();
    await expect(
      recordIdentityCardVersion(supabase, { userId: USER, personaId: PERSONA, card: null, author: 'owner' }),
    ).resolves.toBe(5);
    const deleteIndexes = calls.flatMap((call, index) => (hasOp(call, 'delete') ? [index] : []));
    const insertIndexes = calls.flatMap((call, index) => (hasOp(call, 'insert') ? [index] : []));
    expect(deleteIndexes).toHaveLength(1);
    expect(insertIndexes).toHaveLength(2);
    expect(deleteIndexes[0]).toBeGreaterThan(insertIndexes[1] ?? Number.MAX_SAFE_INTEGER);
    expect(calls.filter((call) => hasOp(call, 'delete')).flatMap((call) => opArgs(call, 'lt'))).toEqual([['version', 5]]);
  });
});

describe('rollbackIdentityCard failures', () => {
  it('maps a version read error to a storage error', async () => {
    handler = () => ({ data: null, error: { code: 'XX000', message: 'read boom' } });
    const failure = await failureOf(rollbackIdentityCard(client().supabase, { userId: USER, personaId: PERSONA, version: 2 }));
    expect(failure.code).toBe('storage');
    expect(failure.message).toBe('identity card version read failed: read boom');
  });

  it('reports not_found and invalid with exact codes and messages', async () => {
    handler = (_call: FakeCall) => ({ data: null });
    const missing = await failureOf(rollbackIdentityCard(client().supabase, { userId: USER, personaId: PERSONA, version: 9 }));
    expect(missing.code).toBe('not_found');
    expect(missing.message).toBe('identity card version not found');

    handler = () => ({ data: versionRow({ card: null }) });
    const cleared = await failureOf(rollbackIdentityCard(client().supabase, { userId: USER, personaId: PERSONA, version: 2 }));
    expect(cleared.code).toBe('invalid');
    expect(cleared.message).toBe('a cleared identity card version cannot be restored');
  });

  it('updates only the owner persona card and records the restored version', async () => {
    const versions: Array<Record<string, unknown>> = [
      { persona_id: PERSONA, user_id: USER, ...versionRow() },
      { persona_id: PERSONA, user_id: USER, ...versionRow({ version: 3, restored_from: null }) },
    ];
    let inserted = false;
    handler = (call) => {
      if (call.table === 'personas') return { data: null };
      if (hasOp(call, 'insert')) {
        inserted = true;
        versions.push(opArgs(call, 'insert')[0]?.[0] as Record<string, unknown>);
        return { data: null };
      }
      if (hasOp(call, 'maybeSingle')) return { data: versionRow() };
      if (inserted) return { data: [{ version: 99 }] };
      return { data: versions.map((row) => ({ version: row.version })) };
    };
    const { supabase, calls } = client();
    await expect(rollbackIdentityCard(supabase, { userId: USER, personaId: PERSONA, version: 2 })).resolves.toEqual({
      card: CARD,
      version: 4,
      restoredFrom: 2,
    });
    const insertIndex = calls.findIndex((call) => hasOp(call, 'insert'));
    expect(calls.slice(insertIndex + 1).some((call) => hasOp(call, 'select'))).toBe(false);
    expect(logger.error).not.toHaveBeenCalled();
    const update = calls.find((call) => call.table === 'personas');
    expect(opArgs(update!, 'update')).toEqual([[{ identity_card: CARD }]]);
    expect(opArgs(update!, 'eq')).toEqual([
      ['id', PERSONA],
      ['user_id', USER],
    ]);
    expect(versions.at(-1)).toMatchObject({ version: 4, author: 'owner', restored_from: 2, card: CARD });
  });

  it('maps a persona update error to a storage error and records nothing', async () => {
    handler = (call) =>
      call.table === 'personas'
        ? { data: null, error: { code: 'XX000', message: 'update boom' } }
        : { data: versionRow() };
    const { supabase, calls } = client();
    const failure = await failureOf(rollbackIdentityCard(supabase, { userId: USER, personaId: PERSONA, version: 2 }));
    expect(failure.code).toBe('storage');
    expect(failure.message).toBe('identity card rollback failed: update boom');
    expect(calls.some((call) => hasOp(call, 'insert'))).toBe(false);
  });

  it('still restores the card when recording the rollback in history fails', async () => {
    const persona: Record<string, unknown> = { id: PERSONA };
    handler = (call) => {
      if (call.table === 'personas') {
        Object.assign(persona, opArgs(call, 'update')[0]?.[0] as Record<string, unknown>);
        return { data: null };
      }
      if (hasOp(call, 'insert')) return { data: null, error: { code: 'XX000', message: 'insert boom secret' } };
      if (hasOp(call, 'maybeSingle')) return { data: versionRow() };
      return { data: [{ version: 3 }] };
    };
    await expect(rollbackIdentityCard(client().supabase, { userId: USER, personaId: PERSONA, version: 2 })).resolves.toEqual({
      card: CARD,
      version: null,
      restoredFrom: 2,
    });
    expect(persona.identity_card).toEqual(CARD);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      '[persona-identity-card] rollback history write failed; identity card already restored',
      undefined,
      { personaId: PERSONA, code: 'storage' },
    );
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain('secret');
  });

  it('still restores the card when recording the rollback throws an unknown failure', async () => {
    handler = (call) => {
      if (call.table === 'personas') return { data: null };
      if (hasOp(call, 'insert')) throw new Error('insert exploded secret');
      if (hasOp(call, 'maybeSingle')) return { data: versionRow() };
      return { data: [{ version: 3 }] };
    };
    await expect(rollbackIdentityCard(client().supabase, { userId: USER, personaId: PERSONA, version: 2 })).resolves.toEqual({
      card: CARD,
      version: null,
      restoredFrom: 2,
    });
    expect(logger.error).toHaveBeenCalledWith(
      '[persona-identity-card] rollback history write failed; identity card already restored',
      undefined,
      { personaId: PERSONA, code: 'unknown' },
    );
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain('secret');
  });
});
