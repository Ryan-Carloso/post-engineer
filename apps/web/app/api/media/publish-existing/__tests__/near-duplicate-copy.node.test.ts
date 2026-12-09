import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { logger } from '@/lib/logger';
import {
  NEAR_DUPLICATE_COPY_RECENT_POSTS,
  NearDuplicateCopyWarningSchema,
} from '@/lib/contracts/schedule-warnings';
import { nearDuplicateCopyWarning } from '../near-duplicate-copy';

const USER_ID = 'user-1';
const PERSONA = '33333333-3333-4333-8333-333333333333';
const OTHER_PERSONA = '44444444-4444-4444-8444-444444444444';
const COPY = {
  title: 'Day 5 of eating only bread',
  description: 'My doctor called me twice and the result surprised everyone #shorts #food',
};

type Call = [string, ...unknown[]];
type Result = { data: unknown; error: unknown };

function fakeSupabase(tables: { schedules?: Result; scheduled_posts?: Result; throwOn?: string }) {
  const calls: Record<string, Call[]> = { schedules: [], scheduled_posts: [] };
  const from = vi.fn((table: string) => {
    if (tables.throwOn === table) throw new Error(`${table} exploded`);
    const tableCalls = calls[table] ?? [];
    calls[table] = tableCalls;
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'is', 'in', 'order']) {
      builder[method] = vi.fn((...args: unknown[]) => {
        tableCalls.push([method, ...args]);
        return builder;
      });
    }
    builder.limit = vi.fn(async (...args: unknown[]) => {
      tableCalls.push(['limit', ...args]);
      const result = table === 'schedules' ? tables.schedules : tables.scheduled_posts;
      return result ?? { data: [], error: null };
    });
    return builder;
  });
  return { client: { from } as never, calls, from };
}

function post(id: string, description: string, title: string | null = null): Record<string, unknown> {
  return { id, title, description };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('nearDuplicateCopyWarning', () => {
  it('names the persona post whose copy matches and reads only that persona, newest first, capped', async () => {
    const { client, calls } = fakeSupabase({
      schedules: { data: [{ id: 'sch-1' }, { id: 'sch-2' }], error: null },
      scheduled_posts: {
        data: [post('slot-old', 'A lighthouse tour at sunrise in Portugal'), post('slot-dup', COPY.description, COPY.title)],
        error: null,
      },
    });

    const warning = await nearDuplicateCopyWarning(client, { isApiKey: false }, { userId: USER_ID, personaId: PERSONA, ...COPY });

    expect(warning).toEqual({ code: 'NEAR_DUPLICATE_COPY', similarPost: { id: 'slot-dup', title: COPY.title, similarity: 1 } });
    expect(NearDuplicateCopyWarningSchema.safeParse(warning).success).toBe(true);
    expect(calls.schedules).toEqual([
      ['select', 'id'],
      ['eq', 'user_id', USER_ID],
      ['eq', 'persona_id', PERSONA],
      ['order', 'created_at', { ascending: false }],
      ['order', 'id', { ascending: false }],
      ['limit', NEAR_DUPLICATE_COPY_RECENT_POSTS],
    ]);
    expect(calls.scheduled_posts).toEqual([
      ['select', 'id, title, description'],
      ['eq', 'user_id', USER_ID],
      ['in', 'schedule_id', ['sch-1', 'sch-2']],
      ['in', 'status', ['pending', 'generating', 'ready', 'awaiting_approval', 'publishing', 'published']],
      ['order', 'created_at', { ascending: false }],
      ['order', 'id', { ascending: false }],
      ['limit', NEAR_DUPLICATE_COPY_RECENT_POSTS],
    ]);
  });

  it('returns null when no recent post is similar', async () => {
    const { client } = fakeSupabase({
      schedules: { data: [{ id: 'sch-1' }], error: null },
      scheduled_posts: { data: [post('slot-1', 'A lighthouse tour at sunrise in Portugal', 'Lighthouse')], error: null },
    });
    await expect(
      nearDuplicateCopyWarning(client, {}, { userId: USER_ID, personaId: PERSONA, ...COPY }),
    ).resolves.toBeNull();
    expect(logger.error).not.toHaveBeenCalled();
  });


  it('compares only with schedules of the named persona', async () => {
    const { client, calls } = fakeSupabase({ schedules: { data: [], error: null } });
    await expect(nearDuplicateCopyWarning(client, {}, { userId: USER_ID, personaId: PERSONA, ...COPY })).resolves.toBeNull();
    expect(calls.schedules).toContainEqual(['eq', 'persona_id', PERSONA]);
    expect(calls.schedules).toContainEqual(['eq', 'user_id', USER_ID]);
    expect(calls.schedules).toContainEqual(['select', 'id']);
    expect(calls.schedules).toContainEqual(['limit', NEAR_DUPLICATE_COPY_RECENT_POSTS]);
    expect(calls.scheduled_posts).toEqual([]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('considers only the newest N posts even when the read returns N + 1', async () => {
    const unrelated = Array.from({ length: NEAR_DUPLICATE_COPY_RECENT_POSTS }, (_, index) =>
      post(`slot-${index}`, `Unrelated story number ${index} about a different topic entirely`),
    );
    const { client } = fakeSupabase({
      schedules: { data: [{ id: 'sch-1' }], error: null },
      scheduled_posts: { data: [...unrelated, post('slot-oldest', COPY.description, COPY.title)], error: null },
    });
    await expect(nearDuplicateCopyWarning(client, {}, { userId: USER_ID, personaId: PERSONA, ...COPY })).resolves.toBeNull();
  });

  it('considers only the newest N schedules even when the read returns N + 1', async () => {
    const schedules = Array.from({ length: NEAR_DUPLICATE_COPY_RECENT_POSTS + 1 }, (_, index) => ({ id: `sch-${index}` }));
    const { client, calls } = fakeSupabase({ schedules: { data: schedules, error: null } });
    await nearDuplicateCopyWarning(client, {}, { userId: USER_ID, personaId: PERSONA, ...COPY });
    const scheduleFilter = calls.scheduled_posts.find((call) => call[0] === 'in' && call[1] === 'schedule_id');
    expect(scheduleFilter?.[2]).toHaveLength(NEAR_DUPLICATE_COPY_RECENT_POSTS);
    expect(scheduleFilter?.[2]).not.toContain(`sch-${NEAR_DUPLICATE_COPY_RECENT_POSTS}`);
  });

  it('lets a persona-scoped API key compare only within its own personas', async () => {
    const scoped = { isApiKey: true, personaIds: [PERSONA, 'not-a-uuid'] };
    const allowed = fakeSupabase({
      schedules: { data: [{ id: 'sch-1' }], error: null },
      scheduled_posts: { data: [post('slot-dup', COPY.description, COPY.title)], error: null },
    });
    await expect(
      nearDuplicateCopyWarning(allowed.client, scoped, { userId: USER_ID, personaId: PERSONA, ...COPY }),
    ).resolves.toMatchObject({ similarPost: { id: 'slot-dup' } });

    const foreign = fakeSupabase({});
    await expect(
      nearDuplicateCopyWarning(foreign.client, scoped, { userId: USER_ID, personaId: OTHER_PERSONA, ...COPY }),
    ).resolves.toBeNull();
    expect(foreign.from).not.toHaveBeenCalled();
  });

  it('never reads with a persona id that is not a uuid', async () => {
    const { from, client } = fakeSupabase({});
    await expect(nearDuplicateCopyWarning(client, {}, { userId: USER_ID, personaId: 'nope', ...COPY })).resolves.toBeNull();
    expect(from).not.toHaveBeenCalled();
  });

  it('skips malformed rows instead of matching them', async () => {
    const { client } = fakeSupabase({
      schedules: { data: [{ id: 42 }, null, { id: 'sch-1' }], error: null },
      scheduled_posts: {
        data: [null, { id: 7, title: null, description: COPY.description }, { id: 'slot-x', title: 5, description: COPY.description }],
        error: null,
      },
    });
    await expect(nearDuplicateCopyWarning(client, {}, { userId: USER_ID, personaId: PERSONA, ...COPY })).resolves.toBeNull();
  });

  it('logs a failed schedules read with the original error and continues without a warning', async () => {
    const readError = { message: 'schedules down', code: '57014' };
    const { client } = fakeSupabase({ schedules: { data: null, error: readError } });
    await expect(nearDuplicateCopyWarning(client, {}, { userId: USER_ID, personaId: PERSONA, ...COPY })).resolves.toBeNull();
    expect(logger.error).toHaveBeenCalledWith('[publish-existing] near-duplicate copy read failed', readError, {
      userId: USER_ID,
      personaId: PERSONA,
    });
  });

  it('logs a failed posts read with the original error and continues without a warning', async () => {
    const readError = { message: 'posts down' };
    const { client } = fakeSupabase({
      schedules: { data: [{ id: 'sch-1' }], error: null },
      scheduled_posts: { data: null, error: readError },
    });
    await expect(nearDuplicateCopyWarning(client, {}, { userId: USER_ID, personaId: PERSONA, ...COPY })).resolves.toBeNull();
    expect(logger.error).toHaveBeenCalledWith('[publish-existing] near-duplicate copy read failed', readError, {
      userId: USER_ID,
      personaId: PERSONA,
    });
  });

  it('logs a thrown read and continues without a warning', async () => {
    const { client } = fakeSupabase({ throwOn: 'schedules' });
    await expect(nearDuplicateCopyWarning(client, {}, { userId: USER_ID, personaId: PERSONA, ...COPY })).resolves.toBeNull();
    expect(logger.error).toHaveBeenCalledWith(
      '[publish-existing] near-duplicate copy read failed',
      expect.objectContaining({ message: 'schedules exploded' }),
      { userId: USER_ID, personaId: PERSONA },
    );
  });

  it('does not match the post against its own schedule on a retry', async () => {
    const { client, calls } = fakeSupabase({
      schedules: { data: [{ id: 'sch-own' }], error: null },
      scheduled_posts: { data: [post('slot-own', COPY.description, COPY.title)], error: null },
    });

    await expect(
      nearDuplicateCopyWarning(client, {}, { userId: USER_ID, personaId: PERSONA, excludeScheduleId: 'sch-own', ...COPY }),
    ).resolves.toBeNull();
    expect(calls.scheduled_posts).toEqual([]);
  });

  it('still matches other schedules when its own schedule is excluded', async () => {
    const { client, calls } = fakeSupabase({
      schedules: { data: [{ id: 'sch-own' }, { id: 'sch-2' }], error: null },
      scheduled_posts: { data: [post('slot-dup', COPY.description, COPY.title)], error: null },
    });

    const warning = await nearDuplicateCopyWarning(client, {}, {
      userId: USER_ID,
      personaId: PERSONA,
      excludeScheduleId: 'sch-own',
      ...COPY,
    });

    expect(warning).toMatchObject({ similarPost: { id: 'slot-dup' } });
    const scheduleFilter = calls.scheduled_posts.find((call) => call[0] === 'in' && call[1] === 'schedule_id');
    expect(scheduleFilter?.[2]).toEqual(['sch-2']);
  });
});
