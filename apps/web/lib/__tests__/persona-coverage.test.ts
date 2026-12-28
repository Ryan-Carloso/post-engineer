import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getPersonaCoverage } from '../persona-coverage';

interface FakeTables {
  personas: unknown;
  persona_default_accounts: unknown;
  schedules: unknown;
  scheduled_posts: unknown;
}

type FakeErrors = Partial<Record<keyof FakeTables, { code: string; message: string }>>;

function fakeSupabase(tables: FakeTables, errors: FakeErrors = {}): SupabaseClient {
  const from = vi.fn((table: string) => {
    const tableError = errors[table as keyof FakeTables] ?? null;
    const rawData = tableError ? null : (tables[table as keyof FakeTables] ?? null);
    let rangeFrom = 0;
    let rangeTo = Number.POSITIVE_INFINITY;
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'limit', 'or', 'order']) {
      builder[method] = () => builder;
    }
    builder.range = (fromIndex: number, toIndex: number) => {
      rangeFrom = fromIndex;
      rangeTo = toIndex;
      return builder;
    };
    builder.maybeSingle = async () => (tableError ? { data: null, error: tableError } : { data: { id: 'p1' }, error: null });
    builder.single = async () => (tableError ? { data: null, error: tableError } : { data: { id: 'p1' }, error: null });
    builder.then = (onFulfilled: (value: unknown) => unknown) =>
      Promise.resolve({
        data: Array.isArray(rawData) ? rawData.slice(rangeFrom, rangeTo + 1) : rawData,
        error: tableError,
      }).then(onFulfilled);
    return builder;
  });
  return { from } as unknown as SupabaseClient;
}

const NOW = new Date('2026-12-27T12:00:00.000Z');
const RECENT = '2026-12-26T12:00:00.000Z';
const OLD = '2026-12-01T12:00:00.000Z';

function baseTables(overrides: Partial<FakeTables> = {}): FakeTables {
  return {
    personas: { id: 'p1' },
    persona_default_accounts: [
      { provider: 'youtube', provider_account_id: 'ch1' },
      { provider: 'blogger', provider_account_id: 'b1' },
      { provider: 'pinterest', provider_account_id: 'pin1' },
    ],
    schedules: [
      { id: 's1', providers: ['youtube'], pinterest_board_id: null },
      { id: 's2', providers: ['blogger'], pinterest_board_id: null },
    ],
    scheduled_posts: [
      { schedule_id: 's1', status: 'published', slot_at: RECENT, published_at: RECENT },
      { schedule_id: 's2', status: 'published', slot_at: OLD, published_at: OLD },
    ],
    ...overrides,
  };
}

describe('getPersonaCoverage', () => {
  it('flags bound networks whose last post is older than 7 days', async () => {
    const coverage = await getPersonaCoverage(fakeSupabase(baseTables()), 'u1', 'p1', NOW);
    expect(coverage.boundProviders).toEqual(['youtube', 'pinterest', 'blogger']);
    expect(coverage.recentProviders).toEqual(['youtube']);
    expect(coverage.gaps).toEqual([
      { provider: 'pinterest', reason: 'no-board' },
      { provider: 'blogger', reason: null },
    ]);
  });

  it('counts a scheduled future post inside the window as recent', async () => {
    const tables = baseTables({
      scheduled_posts: [
        { schedule_id: 's1', status: 'published', slot_at: RECENT, published_at: RECENT },
        { schedule_id: 's2', status: 'ready', slot_at: '2026-12-28T12:00:00.000Z', published_at: null },
      ],
    });
    const coverage = await getPersonaCoverage(fakeSupabase(tables), 'u1', 'p1', NOW);
    expect(coverage.recentProviders).toContain('blogger');
    expect(coverage.gaps.map((gap) => gap.provider)).toEqual(['pinterest']);
  });

  it('ignores failed slots when counting recent posts', async () => {
    const tables = baseTables({
      scheduled_posts: [
        { schedule_id: 's1', status: 'failed', slot_at: RECENT, published_at: null },
        { schedule_id: 's2', status: 'published', slot_at: OLD, published_at: OLD },
      ],
    });
    const coverage = await getPersonaCoverage(fakeSupabase(tables), 'u1', 'p1', NOW);
    expect(coverage.recentProviders).toEqual([]);
  });

  it('pages through schedules past the first page', async () => {
    const schedules = Array.from({ length: 201 }, (_, index) => ({
      id: `s${index}`,
      providers: index === 200 ? ['blogger'] : ['youtube'],
      pinterest_board_id: null,
    }));
    const tables = baseTables({
      schedules,
      scheduled_posts: [
        { schedule_id: 's200', status: 'published', slot_at: RECENT, published_at: RECENT },
      ],
    });
    const coverage = await getPersonaCoverage(fakeSupabase(tables), 'u1', 'p1', NOW);
    expect(coverage.recentProviders).toEqual(['blogger']);
  });

  it('flags every bound network when the persona has no schedules', async () => {
    const coverage = await getPersonaCoverage(fakeSupabase(baseTables({ schedules: [] })), 'u1', 'p1', NOW);
    expect(coverage.recentProviders).toEqual([]);
    expect(coverage.gaps.map((gap) => gap.provider)).toEqual(['youtube', 'pinterest', 'blogger']);
  });

  it('throws when the schedule read fails', async () => {
    await expect(
      getPersonaCoverage(fakeSupabase(baseTables(), { schedules: { code: 'X', message: 'boom' } }), 'u1', 'p1', NOW),
    ).rejects.toThrow('Failed to list persona schedules: boom');
  });

  it('throws when the slot read fails', async () => {
    await expect(
      getPersonaCoverage(fakeSupabase(baseTables(), { scheduled_posts: { code: 'X', message: 'boom' } }), 'u1', 'p1', NOW),
    ).rejects.toThrow('Failed to list persona posts: boom');
  });

  it('skips slots whose schedule is unknown and providers that are not social providers', async () => {
    const tables = baseTables({
      schedules: [{ id: 's1', providers: ['youtube', 'kick'], pinterest_board_id: null }],
      scheduled_posts: [
        { schedule_id: 'ghost', status: 'published', slot_at: RECENT, published_at: RECENT },
        { schedule_id: 's1', status: 'published', slot_at: RECENT, published_at: RECENT },
      ],
    });
    const coverage = await getPersonaCoverage(fakeSupabase(tables), 'u1', 'p1', NOW);
    expect(coverage.recentProviders).toEqual(['youtube']);
  });

  it('drops the no-board reason when any persona schedule carries a board', async () => {
    const tables = baseTables({
      schedules: [{ id: 's1', providers: ['youtube'], pinterest_board_id: 'board-1' }],
      scheduled_posts: [{ schedule_id: 's1', status: 'published', slot_at: RECENT, published_at: RECENT }],
    });
    const coverage = await getPersonaCoverage(fakeSupabase(tables), 'u1', 'p1', NOW);
    expect(coverage.pinterestHasBoard).toBe(true);
    expect(coverage.gaps).toContainEqual({ provider: 'pinterest', reason: null });
  });
});
