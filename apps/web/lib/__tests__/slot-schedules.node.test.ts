import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SCHEDULE_ACCOUNT_COLUMNS } from '@/lib/contracts/providers';
import { readSlotSchedules, readSlotSchedulesAndLegs } from '../slot-schedules';

const COLUMNS = Object.values(SCHEDULE_ACCOUNT_COLUMNS);

function scheduleRow(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, persona_id: 'p1', providers: ['youtube'], ...Object.fromEntries(COLUMNS.map((column) => [column, []])), ...overrides };
}

function fakeClient(answer: (ids: string[]) => { data: unknown; error: { message: string } | null }) {
  const reads: { columns: string; userId: unknown; ids: string[] }[] = [];
  const from = vi.fn((_table: string) => ({
    select: (columns: string) => ({
      eq: (_column: string, userId: unknown) => ({
        in: async (_idColumn: string, ids: string[]) => {
          reads.push({ columns, userId, ids });
          return answer(ids);
        },
      }),
    }),
  }));
  return { client: { from } as unknown as SupabaseClient, from, reads };
}

const slotsOf = (count: number) => Array.from({ length: count }, (_, index) => ({ schedule_id: `s${index}` }));

describe('readSlotSchedules', () => {
  it('returns the persona, networks and every account id of a schedule, whatever the network', async () => {
    const accounts = Object.fromEntries(COLUMNS.map((column) => [column, [`acc-${column}`]]));
    const { client, from, reads } = fakeClient(() => ({ data: [scheduleRow('s0', { persona_id: null, ...accounts })], error: null }));

    const schedules = await readSlotSchedules(client, 'user-1', slotsOf(1));

    expect(schedules).toEqual(new Map([['s0', { personaId: null, providers: ['youtube'], accountIds: COLUMNS.map((column) => `acc-${column}`) }]]));
    expect(from.mock.calls).toEqual([['schedules']]);
    expect(reads).toEqual([{ columns: ['id', 'persona_id', 'providers', ...COLUMNS].join(', '), userId: 'user-1', ids: ['s0'] }]);
  });

  it('derives the target legs per provider from the same single read', async () => {
    const row = scheduleRow('s0', {
      providers: ['youtube', 'instagram'],
      youtube_account_ids: ['yt-1', 'yt-2'],
      instagram_account_ids: ['ig-1'],
    });
    const { client, reads } = fakeClient(() => ({ data: [row], error: null }));

    const read = await readSlotSchedulesAndLegs(client, 'user-1', slotsOf(1));

    expect(read).not.toBeInstanceOf(Error);
    if (read instanceof Error) throw read;
    expect(reads).toHaveLength(1);
    expect(read.schedules.get('s0')).toEqual({
      personaId: 'p1',
      providers: ['youtube', 'instagram'],
      accountIds: ['yt-1', 'yt-2', 'ig-1'],
    });
    expect(read.targetLegs.get('s0')).toEqual([
      { provider: 'youtube', accountId: 'yt-1' },
      { provider: 'youtube', accountId: 'yt-2' },
      { provider: 'instagram', accountId: 'ig-1' },
    ]);
  });

  it('skips legs of unknown networks, empty account ids and null account columns', async () => {
    const rows = [
      scheduleRow('s0', { providers: ['myspace'], youtube_account_ids: ['yt-1'] }),
      scheduleRow('s1', { providers: ['youtube'], youtube_account_ids: [''] }),
      scheduleRow('s2', { providers: ['tumblr'], tumblr_account_ids: null }),
    ];
    const { client } = fakeClient((ids) => ({ data: rows.filter((row) => ids.includes(row.id as string)), error: null }));

    const read = await readSlotSchedulesAndLegs(client, 'user-1', slotsOf(3));

    expect(read).not.toBeInstanceOf(Error);
    if (read instanceof Error) throw read;
    expect(read.targetLegs.get('s0')).toEqual([]);
    expect(read.targetLegs.get('s1')).toEqual([]);
    expect(read.targetLegs.get('s2')).toEqual([]);
    expect(read.schedules.get('s0')?.accountIds).toEqual(['yt-1']);
  });

  it('asks once per schedule and reads nothing without posts', async () => {
    const { client, reads } = fakeClient((ids) => ({ data: ids.map((id) => scheduleRow(id)), error: null }));
    await readSlotSchedules(client, 'user-1', [...slotsOf(2), ...slotsOf(2)]);
    expect(reads.map((read) => read.ids)).toEqual([['s0', 's1']]);
    expect(await readSlotSchedules(client, 'user-1', [])).toEqual(new Map());
    expect(reads).toHaveLength(1);
  });

  it('reads a full calendar in batches that fit in a request URL', async () => {
    const { client, reads } = fakeClient((ids) => ({ data: ids.map((id) => scheduleRow(id)), error: null }));
    const schedules = await readSlotSchedules(client, 'user-1', slotsOf(1000));
    expect(schedules).toHaveProperty('size', 1000);
    expect(Math.max(...reads.map((read) => read.ids.length))).toBeLessThanOrEqual(200);
    expect(reads.flatMap((read) => read.ids)).toEqual(slotsOf(1000).map((slot) => slot.schedule_id));
  });

  it('reports an unexpected schedule shape instead of throwing', async () => {
    const badRow = fakeClient(() => ({ data: [scheduleRow('s0', { providers: 'youtube' })], error: null }));
    const badRowResult = await readSlotSchedules(badRow.client, 'user-1', slotsOf(1));
    expect(badRowResult).toBeInstanceOf(Error);
    expect(badRowResult).toHaveProperty('message', 'slot schedules read failed: unexpected schedule row shape');

    const nullAccounts = fakeClient(() => ({ data: [scheduleRow('s0', { [COLUMNS[0] as string]: null })], error: null }));
    const nullResult = await readSlotSchedules(nullAccounts.client, 'user-1', slotsOf(1));
    expect(nullResult).toBeInstanceOf(Error);
    expect(nullResult).toHaveProperty('message', 'slot schedules read failed: unexpected schedule row shape');
  });

  it('reads a null or missing account column of a newer network as no accounts', async () => {
    const nullable = ['tumblr_account_ids', 'wordpress_account_ids', 'blogger_account_ids', 'mastodon_account_ids', 'devto_account_ids', 'hashnode_account_ids'];
    const row = scheduleRow('s0', Object.fromEntries(nullable.map((column) => [column, null])));
    delete row['wordpress_account_ids'];
    const { client } = fakeClient(() => ({ data: [row], error: null }));

    const schedules = await readSlotSchedules(client, 'user-1', slotsOf(1));

    expect(schedules).toEqual(new Map([['s0', { personaId: 'p1', providers: ['youtube'], accountIds: [] }]]));
  });

  it('reports a failed batch instead of a partial answer', async () => {
    const { client } = fakeClient((ids) =>
      ids.includes('s200') ? { data: null, error: { message: 'boom' } } : { data: ids.map((id) => scheduleRow(id)), error: null },
    );
    const result = await readSlotSchedules(client, 'user-1', slotsOf(400));
    expect(result).toBeInstanceOf(Error);
    expect(result).toHaveProperty('message', 'slot schedules read failed: boom');
  });
});
