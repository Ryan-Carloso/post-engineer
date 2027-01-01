import { describe, expect, it, vi } from 'vitest';

const storeMock = vi.hoisted(() => ({ updateSlot: vi.fn(async () => undefined) }));
vi.mock('@/lib/publisher/store', () => ({ createPublisherStore: () => ({ updateSlot: storeMock.updateSlot }) }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({}) }));

import {
  loadLiveNativeSlotIds,
  loadNativeSyncSlot,
  loadNativeSyncSlotsOfAccount,
  loadNativeSyncSlotsOfSchedule,
  nativeOutcomeOf,
  nativeSyncDeps,
  nativeSyncSlotOf,
} from '@/lib/native/sync-store';
import type { NativeSyncSlot } from '@/lib/native/sync';

const PUBLISH_AT = '2026-12-20T18:00:00.000Z';

interface FakeCall {
  table: string;
  ops: Array<{ method: string; args: unknown[] }>;
}

function fakeSupabase(data: unknown, count: number | null = null) {
  const calls: FakeCall[] = [];
  const client = {
    from: vi.fn((table: string) => {
      const call: FakeCall = { table, ops: [] };
      calls.push(call);
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'in', 'or', 'order', 'limit', 'update']) {
        builder[method] = (...args: unknown[]) => {
          call.ops.push({ method, args });
          return builder;
        };
      }
      builder.maybeSingle = async () => {
        call.ops.push({ method: 'maybeSingle', args: [] });
        return { data, error: null };
      };
      builder.then = (onFulfilled: (value: unknown) => unknown) =>
        Promise.resolve({ data, error: null, count }).then(onFulfilled);
      return builder;
    }),
  };
  return { client: client as never, calls };
}

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'slot-1',
    user_id: 'user-1',
    slot_at: PUBLISH_AT,
    publish_not_before: null,
    media_kind: 'upload',
    title: 'Title',
    description: 'Copy',
    youtube_tags: ['tag-a', ''],
    publish_outcomes: [
      {
        provider: 'youtube',
        accountId: 'acct-yt',
        video: '',
        status: 'scheduled',
        attempts: 1,
        code: null,
        requiresUser: false,
        notice: null,
        error: null,
        retryAt: null,
        native: { network: 'youtube', remoteId: 'vid-1', publishAt: PUBLISH_AT, syncedVersion: 2, status: 'scheduled' },
      },
    ],
    ...overrides,
  };
}

describe('nativeSyncSlotOf', () => {
  it('reads the fields the network call needs', () => {
    expect(nativeSyncSlotOf(row())).toEqual({
      id: 'slot-1',
      userId: 'user-1',
      slotAt: PUBLISH_AT,
      publishNotBefore: null,
      mediaKind: 'upload',
      title: 'Title',
      description: 'Copy',
      tags: ['tag-a'],
      outcomes: [
        expect.objectContaining({
          provider: 'youtube',
          accountId: 'acct-yt',
          native: expect.objectContaining({ remoteId: 'vid-1', syncedVersion: 2 }),
        }),
      ],
    });
  });

  it('skips a row without an owner, an id or a native array', () => {
    expect(nativeSyncSlotOf(row({ user_id: null }))).toBeNull();
    expect(nativeSyncSlotOf(row({ id: '' }))).toBeNull();
    expect(nativeSyncSlotOf(null)).toBeNull();
    expect(nativeSyncSlotOf(row({ publish_outcomes: 'nonsense' }))).toMatchObject({ outcomes: [] });
  });

  it('drops empty tags and keeps the rest', () => {
    expect(nativeSyncSlotOf(row({ youtube_tags: [] }))?.tags).toBeNull();
    expect(nativeSyncSlotOf(row({ youtube_tags: null }))?.tags).toBeNull();
  });
});

describe('loadNativeSyncSlot', () => {
  it('reads one slot of the user', async () => {
    const { client, calls } = fakeSupabase(row());

    const slot = await loadNativeSyncSlot(client, 'slot-1', 'user-1');

    expect(slot?.id).toBe('slot-1');
    expect(calls[0]?.table).toBe('scheduled_posts');
    expect(calls[0]?.ops.map((op) => op.method)).toEqual(['select', 'eq', 'eq', 'maybeSingle']);
    expect(calls[0]?.ops[1]?.args).toEqual(['id', 'slot-1']);
    expect(calls[0]?.ops[2]?.args).toEqual(['user_id', 'user-1']);
  });

  it('returns null when the slot is not there', async () => {
    const { client } = fakeSupabase(null);
    expect(await loadNativeSyncSlot(client, 'slot-1', 'user-1')).toBeNull();
  });
});

describe('loadNativeSyncSlotsOfSchedule', () => {
  it('reads the slots of one schedule', async () => {
    const { client, calls } = fakeSupabase([row(), row({ id: 'slot-2', user_id: null })]);

    const slots = await loadNativeSyncSlotsOfSchedule(client, 's1', 'user-1');

    expect(slots.map((slot) => slot.id)).toEqual(['slot-1']);
    expect(calls[0]?.ops[1]?.args).toEqual(['schedule_id', 's1']);
  });
});

describe('loadLiveNativeSlotIds', () => {
  it('asks in batches for the slots of the user whose item can still be cancelled on a network', async () => {
    const scheduleIds = Array.from({ length: 250 }, (_, index) => `s${index}`);
    const { client, calls } = fakeSupabase([{ id: 'slot-1' }], 1);

    expect(await loadLiveNativeSlotIds(client, scheduleIds, 'user-1')).toEqual(['slot-1', 'slot-1', 'slot-1']);

    const argsOf = (method: string) => calls.map((call) => call.ops.find((op) => op.method === method)?.args);
    expect(argsOf('in')).toEqual([
      ['schedule_id', scheduleIds.slice(0, 100)],
      ['schedule_id', scheduleIds.slice(100, 200)],
      ['schedule_id', scheduleIds.slice(200)],
    ]);
    expect(argsOf('eq')).toEqual([1, 2, 3].map(() => ['user_id', 'user-1']));
    expect(argsOf('or')[0]).toEqual([
      ['scheduled', 'out_of_sync', 'unknown']
        .map((status) => `publish_outcomes.cs.[{"native":{"status":"${status}"}}]`)
        .join(','),
    ]);
  });
});

describe('loadNativeSyncSlotsOfAccount', () => {
  function pagedSupabase(rows: Record<string, unknown>[], maxRows: number) {
    return {
      from: () => {
        let found = rows;
        let limit = maxRows;
        const filters: string[] = [];
        const builder = {
          select: () => builder,
          eq: (column: string, value: unknown) => {
            found = found.filter((item) => item[column] === value);
            return builder;
          },
          in: (column: string, values: unknown[]) => {
            found = found.filter((item) => values.includes(item[column]));
            return builder;
          },
          or: (filter: string) => {
            filters.push(filter);
            return builder;
          },
          gt: (column: string, value: string) => {
            found = found.filter((item) => String(item[column]) > value);
            return builder;
          },
          order: () => builder,
          limit: (count: number) => {
            limit = Math.min(count, maxRows);
            return builder;
          },
          then: (resolve: (value: unknown) => unknown) =>
            Promise.resolve({ data: found.slice(0, limit), error: null, count: found.length }).then(resolve),
        };
        return builder;
      },
    } as never;
  }

  it('keeps only the slots that have an item for the account', async () => {
    const other = row({
      id: 'slot-2',
      publish_outcomes: [{ provider: 'instagram', accountId: 'acct-ig', status: 'retrying', native: undefined }],
    });
    const stored = [row(), other, row({ id: 'slot-3', user_id: 'user-2' })].map((item) => ({ ...item, status: 'ready' }));
    const slots = await loadNativeSyncSlotsOfAccount(pagedSupabase(stored, 1000), 'user-1', 'youtube', 'acct-yt');
    expect(slots.map((slot) => slot.id)).toEqual(['slot-1']);
  });

  it('reads every post when there are more than one page of them', async () => {
    const ids = Array.from({ length: 250 }, (_, index) => `slot-${String(index).padStart(3, '0')}`);
    const slots = await loadNativeSyncSlotsOfAccount(pagedSupabase(ids.map((id) => row({ id, status: 'ready' })), 100), 'user-1', 'youtube', 'acct-yt');
    expect(slots.map((slot) => slot.id)).toEqual(ids);
  });

  it('fails instead of missing posts when a read fails', async () => {
    const failing = { from: () => ({ select: () => ({ eq: () => ({ in: async () => ({ data: null, error: { message: 'down' } }), or: () => ({ order: () => ({ limit: async () => ({ data: [{ id: 'slot-1' }], error: null, count: 1 }) }) }) }) }) }) } as never;
    await expect(loadNativeSyncSlotsOfAccount(failing, 'user-1', 'youtube', 'acct-yt')).rejects.toThrow('scheduled_posts native read failed: down');
  });
});

describe('nativeOutcomeOf', () => {
  it('finds the native outcome of one account', () => {
    const slot = nativeSyncSlotOf(row()) as NativeSyncSlot;
    expect(nativeOutcomeOf(slot, 'youtube', 'acct-yt')?.accountId).toBe('acct-yt');
    expect(nativeOutcomeOf(slot, 'youtube', 'acct-other')).toBeNull();
    expect(nativeOutcomeOf(slot, 'facebook', 'acct-yt')).toBeNull();
  });
});

describe('nativeSyncDeps', () => {
  it('saves the outcomes on the slot row it was given', async () => {
    const deps = nativeSyncDeps();
    await deps.saveOutcomes('slot-1', []);

    expect(storeMock.updateSlot).toHaveBeenCalledWith('slot-1', { publish_outcomes: [] });
    expect(deps.adapter('youtube').network).toBe('youtube');
    expect(deps.clock()).toBeInstanceOf(Date);
  });
});
