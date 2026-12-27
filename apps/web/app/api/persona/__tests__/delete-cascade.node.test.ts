import '@testing-library/jest-dom/vitest';

vi.mock('@/lib/storage/r2-objects', async () => (await import('@/test/r2-objects-mock')).r2ObjectsMock());
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));
vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));
vi.mock('@/lib/analytics', () => ({
  trackApiEvent: vi.fn(),
}));
const posthogMock = vi.hoisted(() => ({
  capture: vi.fn(),
  captureAs: vi.fn(),
  captureException: vi.fn(),
  captureExceptionAs: vi.fn(),
}));
vi.mock('@/lib/posthog-server', () => ({
  getPostHogServer: vi.fn(() => posthogMock),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/lib/dispatch/dispatch', () => ({
  syncSlotsDispatch: vi.fn(async () => []),
}));
vi.mock('@/lib/native/sync-actions', () => ({
  cancelNativeOnSchedules: vi.fn(async () => null),
}));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn().mockResolvedValue(null) };
});
const afterResults: unknown[] = [];
vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return {
    ...actual,
    after: (callback: () => unknown) => {
      void Promise.resolve().then(() => {
        afterResults.push(callback());
      });
    },
  };
});

import { DELETE } from '../route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { trackApiEvent } from '@/lib/analytics';
import { logger } from '@/lib/logger';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { syncSlotsDispatch } from '@/lib/dispatch/dispatch';
import { cancelNativeOnSchedules } from '@/lib/native/sync-actions';

const USER_ID = 'user-uuid-1';
const OTHER_USER = 'user-uuid-2';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PERSONA = '22222222-2222-4222-8222-222222222222';

type Row = Record<string, unknown>;

function baseTables(): Record<string, Row[]> {
  return {
    personas: [
      { id: PERSONA_ID, name: 'Ryan', user_id: USER_ID, photo_path: 'user-uuid-1/persona-uuid-1/photo.png' },
      { id: OTHER_PERSONA, name: 'Other', user_id: OTHER_USER, photo_path: null },
    ],
    schedules: [
      { id: 'sched-1', persona_id: PERSONA_ID, user_id: USER_ID },
      { id: 'sched-2', persona_id: PERSONA_ID, user_id: USER_ID },
      { id: 'sched-9', persona_id: OTHER_PERSONA, user_id: OTHER_USER },
    ],
    scheduled_posts: [
      { id: 'slot-1', schedule_id: 'sched-1', user_id: USER_ID },
      { id: 'slot-2', schedule_id: 'sched-1', user_id: USER_ID },
      { id: 'slot-3', schedule_id: 'sched-2', user_id: USER_ID },
      { id: 'slot-9', schedule_id: 'sched-9', user_id: OTHER_USER },
    ],
  };
}

const SERVER_ROW_CAP = 1000;
const MAX_IDS_IN_URL = 400;

function makeClient(
  tables: Record<string, Row[]>,
  deleteErrorOn?: string,
  removeError: unknown = null,
  deleteNoopOn?: string,
  deleteNullCountOn?: string,
) {
  const deletes: string[] = [];
  const from = (table: string) => {
    const predicates: Array<(row: Row) => boolean> = [];
    const builder = {
      select: vi.fn(() => builder),
      eq: vi.fn((col: string, val: unknown) => {
        predicates.push((row) => row[col] === val);
        return builder;
      }),
      in: vi.fn((col: string, vals: unknown[]) => {
        predicates.push((row) => vals.includes(row[col]));
        return builder;
      }),
      gt: vi.fn((col: string, val: string) => {
        predicates.push((row) => String(row[col]) > val);
        return builder;
      }),
      order: vi.fn(() => builder),
      limit: vi.fn(() => builder),
      single: vi.fn(async () => {
        const rows = (tables[table] ?? []).filter((r) => predicates.every((p) => p(r)));
        if (rows.length === 0) {
          return { data: null, error: { code: 'PGRST116', message: 'zero rows' } };
        }
        return { data: rows[0], error: null };
      }),
      delete: vi.fn(() => {
        deletes.push(table);
        const delPredicates: Array<(row: Row) => boolean> = [];
        const delBuilder = {
          eq: vi.fn((col: string, val: unknown) => {
            delPredicates.push((row) => row[col] === val);
            return delBuilder;
          }),
          in: vi.fn((col: string, vals: unknown[]) => {
            if (vals.length > MAX_IDS_IN_URL) throw new Error('URL too long');
            delPredicates.push((row) => vals.includes(row[col]));
            return delBuilder;
          }),
          select: vi.fn(() => delBuilder),
          then: (resolve: (v: unknown) => void) => {
            if (deleteErrorOn === table) {
              resolve({ data: null, error: { message: 'boom' }, count: null });
              return;
            }
            if (deleteNoopOn === table) {
              resolve({ data: [], error: null, count: 0 });
              return;
            }
            if (deleteNullCountOn === table) {
              const doomedNull = (tables[table] ?? []).filter((row) =>
                delPredicates.every((p) => p(row)),
              );
              tables[table] = (tables[table] ?? []).filter(
                (row) => !delPredicates.every((p) => p(row)),
              );
              resolve({ data: doomedNull.slice(0, SERVER_ROW_CAP), error: null, count: null });
              return;
            }
            const doomed = (tables[table] ?? []).filter((row) =>
              delPredicates.every((p) => p(row)),
            );
            tables[table] = (tables[table] ?? []).filter(
              (row) => !delPredicates.every((p) => p(row)),
            );
            resolve({ data: doomed.slice(0, SERVER_ROW_CAP), error: null, count: doomed.length });
          },
        };
        return delBuilder;
      }),
      then: (resolve: (v: unknown) => void) => {
        const rows = (tables[table] ?? []).filter((r) => predicates.every((p) => p(r)));
        resolve({ data: rows.slice(0, SERVER_ROW_CAP), error: null, count: rows.length });
      },
    };
    return builder;
  };

  const removed: string[][] = [];
  const client = {
    from: vi.fn(from),
    storage: {
      from: vi.fn(() => ({
        remove: vi.fn(async (paths: string[]) => {
          removed.push(paths);
          return { error: removeError };
        }),
      })),
    },
  };
  return { client, deletes, removed };
}

function setup(
  tables?: Record<string, Row[]>,
  deleteErrorOn?: string,
  isApiKey = false,
  removeError: unknown = null,
  deleteNoopOn?: string,
  deleteNullCountOn?: string,
) {
  const t = tables ?? baseTables();
  const { client, deletes, removed } = makeClient(t, deleteErrorOn, removeError, deleteNoopOn, deleteNullCountOn);
  vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'cookie-token', isApiKey, keyId: isApiKey ? 'key-1' : undefined },
    error: null,
  } as never);
  return { tables: t, deletes, removed, client };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const del = (personaId: string) =>
  DELETE(new Request(`http://localhost/api/persona?personaId=${personaId}`, { method: 'DELETE' }));

const flushAfterCallbacks = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('DELETE /api/persona cascade', () => {
  it('deletes on the service client when the cookie session delete is denied', async () => {
    const sessionTables = baseTables();
    const serviceTables = baseTables();
    const session = makeClient(sessionTables);
    const service = makeClient(serviceTables);
    const sessionFrom = session.client.from;
    session.client.from = vi.fn((table: string) => {
      const builder = sessionFrom(table);
      builder.delete = vi.fn(() => {
        const denied = {
          eq: () => denied,
          in: () => denied,
          then: (resolve: (value: unknown) => void) => {
            resolve({ data: null, error: { code: '42501', message: 'permission denied for table' }, count: null });
          },
        };
        return denied;
      }) as unknown as typeof builder.delete;
      return builder;
    });
    vi.mocked(createSupabaseServerClient).mockResolvedValue(session.client as never);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(service.client as never);
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: USER_ID, accessToken: 'cookie-token', isApiKey: false },
      error: null,
    } as never);

    const res = await del(PERSONA_ID);
    expect(res.status).toBe(200);
    expect(session.deletes).toEqual([]);
    expect(service.deletes).toEqual([
      'scheduled_posts',
      'schedules',
      'personas',
    ]);
  });

  it('deletes slots, schedules and the persona — in that order', async () => {
    const { deletes } = setup();
    const res = await del(PERSONA_ID);
    const body = (await res.json()) as { success: boolean };

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(deletes).toEqual(['scheduled_posts', 'schedules', 'personas']);
    expect(syncSlotsDispatch).toHaveBeenCalledWith(['slot-1', 'slot-2', 'slot-3']);
  });

  it('cancels the posts scheduled on the networks for every schedule of the persona first', async () => {
    const { deletes } = setup();
    let deletesWhenCancelled = -1;
    vi.mocked(cancelNativeOnSchedules).mockImplementationOnce(async () => {
      deletesWhenCancelled = deletes.length;
      return null;
    });

    const res = await del(PERSONA_ID);

    expect(res.status).toBe(200);
    expect(cancelNativeOnSchedules).toHaveBeenCalledWith('DELETE /api/persona', ['sched-1', 'sched-2'], USER_ID);
    expect(deletesWhenCancelled).toBe(0);
    expect(deletes).toEqual(['scheduled_posts', 'schedules', 'personas']);
  });

  it('refuses the persona delete while a scheduled item is still live on a network', async () => {
    const { deletes } = setup();
    vi.mocked(cancelNativeOnSchedules).mockResolvedValueOnce(
      NextResponse.json({ success: false, error: 'still live on YouTube' }, { status: 409 }),
    );

    const res = await del(PERSONA_ID);

    expect(res.status).toBe(409);
    expect(deletes).toEqual([]);
  });

  it('sets no alarm when the slot delete fails', async () => {
    setup(baseTables(), 'scheduled_posts');
    const res = await del(PERSONA_ID);
    expect(res.status).toBe(500);
    expect(syncSlotsDispatch).not.toHaveBeenCalled();
  });

  it('answers 500 and deletes nothing when the scheduled items cannot be read', async () => {
    const { deletes } = setup();
    vi.mocked(cancelNativeOnSchedules).mockRejectedValueOnce(new Error('connection lost'));

    const res = await del(PERSONA_ID);

    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ success: false, code: 'INTERNAL_ERROR' });
    expect(deletes).toEqual([]);
  });

  describe('with more posts than one request can carry', () => {
    const POSTS = 1500;
    const idAt = (prefix: string, index: number): string => `${prefix}-${String(index).padStart(5, '0')}`;

    function hugeTables(): Record<string, Row[]> {
      const tables = baseTables();
      const mine = Array.from({ length: POSTS }, (_, index) => idAt('big', index));
      return {
        personas: [...tables.personas, { id: 'persona-kept', name: 'Kept', user_id: USER_ID, photo_path: null }],
        schedules: [
          ...mine.map((id) => ({ id, persona_id: PERSONA_ID, user_id: USER_ID })),
          { id: 'sched-kept', persona_id: 'persona-kept', user_id: USER_ID },
          { id: 'sched-9', persona_id: OTHER_PERSONA, user_id: OTHER_USER },
        ],
        scheduled_posts: [
          ...mine.map((id, index) => ({ id: idAt('post', index), schedule_id: id, user_id: USER_ID })),
          { id: 'slot-kept', schedule_id: 'sched-kept', user_id: USER_ID },
          { id: 'slot-9', schedule_id: 'sched-9', user_id: OTHER_USER },
          { id: 'slot-foreign', schedule_id: idAt('big', 0), user_id: OTHER_USER },
        ],
      };
    }

    it('deletes every post, in batches, and only the posts of this persona and user', async () => {
      const { tables, deletes } = setup(hugeTables());

      const res = await del(PERSONA_ID);

      expect(res.status).toBe(200);
      expect(tables.scheduled_posts.map((row) => row.id)).toEqual(['slot-kept', 'slot-9', 'slot-foreign']);
      expect(tables.schedules.map((row) => row.id)).toEqual(['sched-kept', 'sched-9']);
      expect(tables.personas.map((row) => row.id)).toEqual([OTHER_PERSONA, 'persona-kept']);
      expect(deletes).toEqual([...Array<string>(15).fill('scheduled_posts'), 'schedules', 'personas']);
      expect(vi.mocked(syncSlotsDispatch).mock.calls.flatMap(([ids]) => [...ids])).toHaveLength(POSTS);
      expect(cancelNativeOnSchedules).toHaveBeenCalledTimes(1);
      expect(vi.mocked(cancelNativeOnSchedules).mock.calls[0]?.[1]).toHaveLength(POSTS);
      await vi.waitFor(() => expect(posthogMock.captureAs).toHaveBeenCalledTimes(1));
      expect(posthogMock.captureAs.mock.calls[0]?.[2]).toMatchObject({ schedulesDeleted: POSTS, slotsDeleted: POSTS });
    });

    it('keeps the persona and its schedules when a batch fails half way, and a retry finishes the job', async () => {
      const failing = setup(hugeTables());
      const realFrom = failing.client.from.getMockImplementation();
      if (realFrom === undefined) throw new Error('the fake client has no from()');
      let slotDeletes = 0;
      failing.client.from.mockImplementation((table: string) => {
        const builder = realFrom(table);
        const realDelete = builder.delete;
        builder.delete = vi.fn(() => {
          const query = realDelete();
          if (table !== 'scheduled_posts') return query;
          slotDeletes += 1;
          if (slotDeletes === 8) {
            query.then = (resolve) => resolve({ data: null, error: { message: 'connection lost' }, count: null });
          }
          return query;
        });
        return builder;
      });

      const first = await del(PERSONA_ID);

      expect(first.status).toBe(500);
      expect(await first.json()).toMatchObject({ success: false, code: 'INTERNAL_ERROR' });
      expect(failing.deletes).not.toContain('schedules');
      expect(failing.deletes).not.toContain('personas');
      const scheduleIds = new Set(failing.tables.schedules.map((row) => row.id));
      expect(failing.tables.scheduled_posts.filter((row) => !scheduleIds.has(row.schedule_id))).toEqual([]);
      expect(failing.tables.schedules).toHaveLength(POSTS + 2);
      expect(failing.tables.personas.some((row) => row.id === PERSONA_ID)).toBe(true);
      expect(logger.error).toHaveBeenCalledWith(
        '[api/persona] cascade delete failed at scheduled_posts',
        expect.anything(),
        expect.objectContaining({ persona_id: PERSONA_ID, slotsDeleted: 700 }),
      );

      const retry = await del(PERSONA_ID);

      expect(retry.status).toBe(200);
      expect(failing.tables.scheduled_posts.map((row) => row.id)).toEqual(['slot-kept', 'slot-9', 'slot-foreign']);
      expect(failing.tables.schedules.map((row) => row.id)).toEqual(['sched-kept', 'sched-9']);
      expect(failing.tables.personas.some((row) => row.id === PERSONA_ID)).toBe(false);
    });
  });

  it('deletes over 1000 posts on one schedule in slot batches, cancelling every alarm', async () => {
    const tables = baseTables();
    const posts = Array.from({ length: 1200 }, (_, index) => ({
      id: `slot-${String(index).padStart(5, '0')}`,
      schedule_id: 'sched-1',
      user_id: USER_ID,
      status: 'published',
      media_kind: null,
      media_ref: null,
      thumbnail_upload_id: null,
    }));
    const { tables: after, deletes } = setup({
      personas: tables.personas,
      schedules: [
        { id: 'sched-1', persona_id: PERSONA_ID, user_id: USER_ID },
        { id: 'sched-9', persona_id: OTHER_PERSONA, user_id: OTHER_USER },
      ],
      scheduled_posts: [...posts, { id: 'slot-9', schedule_id: 'sched-9', user_id: OTHER_USER }],
    });

    const res = await del(PERSONA_ID);

    expect(res.status).toBe(200);
    expect(after.scheduled_posts.map((row) => row.id)).toEqual(['slot-9']);
    expect(deletes).toEqual([...Array<string>(12).fill('scheduled_posts'), 'schedules', 'personas']);
    const alarmed = vi.mocked(syncSlotsDispatch).mock.calls.flatMap(([ids]) => [...ids]);
    expect(alarmed).toHaveLength(1200);
    expect(new Set(alarmed).size).toBe(1200);
    await vi.waitFor(() => expect(posthogMock.captureAs).toHaveBeenCalledTimes(1));
    expect(posthogMock.captureAs.mock.calls[0]?.[2]).toMatchObject({ schedulesDeleted: 1, slotsDeleted: 1200 });
  });

  it('logs storage cleanup failures on the after() path without failing the delete', async () => {
    setup(undefined, undefined, false, { message: 'storage down' });
    const res = await del(PERSONA_ID);
    expect(res.status).toBe(200);
    await flushAfterCallbacks();
    expect(logger.error).toHaveBeenCalledWith(
      '[api/persona] storage cleanup failed after delete',
      expect.objectContaining({ message: 'legacy bucket: storage down' }),
      expect.objectContaining({ paths: expect.any(Array) }),
    );
  });

  it('also deletes a post created on a schedule while the delete is already running', async () => {
    const { tables } = setup();
    let inserted = false;
    vi.mocked(syncSlotsDispatch).mockImplementation(async () => {
      if (!inserted) {
        inserted = true;
        tables.scheduled_posts.push({ id: 'slot-4', schedule_id: 'sched-1', user_id: USER_ID });
      }
      return [];
    });

    const response = await del(PERSONA_ID);

    expect(response.status).toBe(200);
    expect(tables.scheduled_posts.some((r) => r.id === 'slot-4')).toBe(false);
    const dispatched = vi.mocked(syncSlotsDispatch).mock.calls.flatMap((call) => call[0] as string[]);
    expect(dispatched).toContain('slot-4');
  });

  it('also deletes a post created on an earlier schedule batch while a later batch is deleting', async () => {
    const tables = baseTables();
    tables.schedules = Array.from({ length: 101 }, (_, i) => ({
      id: `sched-x${String(i).padStart(3, '0')}`,
      persona_id: PERSONA_ID,
      user_id: USER_ID,
    }));
    tables.scheduled_posts = tables.schedules.map((schedule, i) => ({
      id: `slot-x${String(i).padStart(3, '0')}`,
      schedule_id: schedule.id,
      user_id: USER_ID,
    }));
    const { tables: t } = setup(tables);
    let dispatchCalls = 0;
    vi.mocked(syncSlotsDispatch).mockImplementation(async () => {
      dispatchCalls += 1;
      if (dispatchCalls === 2) {
        t.scheduled_posts.push({ id: 'slot-late', schedule_id: 'sched-x000', user_id: USER_ID });
      }
      return [];
    });

    const response = await del(PERSONA_ID);

    expect(response.status).toBe(200);
    expect(t.scheduled_posts.some((r) => r.id === 'slot-late')).toBe(false);
    const dispatched = vi.mocked(syncSlotsDispatch).mock.calls.flatMap((call) => call[0] as string[]);
    expect(dispatched).toContain('slot-late');
  });

  it('fails instead of looping forever when a post delete reports success but removes nothing', async () => {
    const { tables } = setup(undefined, undefined, false, null, 'scheduled_posts');

    const response = await del(PERSONA_ID);

    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      '[api/persona] cascade delete failed at scheduled_posts',
      expect.anything(),
      expect.anything(),
    );
    expect(tables.scheduled_posts.some((r) => r.id === 'slot-1')).toBe(true);
    expect(tables.personas.some((r) => r.id === PERSONA_ID)).toBe(true);
  });

  it('fails with the missing-total error when a post delete returns no count', async () => {
    const { tables } = setup(undefined, undefined, false, null, undefined, 'scheduled_posts');

    const response = await del(PERSONA_ID);

    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      '[api/persona] cascade delete failed at scheduled_posts',
      expect.objectContaining({ message: 'post delete came back without a total' }),
      expect.anything(),
    );
    expect(tables.personas.some((r) => r.id === PERSONA_ID)).toBe(true);
  });

  it('leaves no orphan rows behind', async () => {
    const { tables } = setup();
    await del(PERSONA_ID);

    expect(tables.personas.some((r) => r.id === PERSONA_ID)).toBe(false);
    expect(tables.schedules.some((r) => r.persona_id === PERSONA_ID)).toBe(false);
    expect(tables.scheduled_posts.some((r) => ['slot-1', 'slot-2', 'slot-3'].includes(r.id as string))).toBe(false);
  });

  it('leaves another user\u2019s data untouched', async () => {
    const { tables } = setup();
    await del(PERSONA_ID);

    expect(tables.personas.some((r) => r.id === OTHER_PERSONA)).toBe(true);
    expect(tables.schedules.some((r) => r.id === 'sched-9')).toBe(true);
    expect(tables.scheduled_posts.some((r) => r.id === 'slot-9')).toBe(true);
  });

  it('never touches the user profile', async () => {
    const { client } = setup();
    await del(PERSONA_ID);
    const touchedTables = vi.mocked(client.from).mock.calls.map((c) => c[0]);
    expect(touchedTables).not.toContain('user_profiles');
  });

  it('hands after() the cleanup promise so the function waits for the storage delete', async () => {
    afterResults.length = 0;
    const { removed } = setup();
    await del(PERSONA_ID);
    await flushAfterCallbacks();
    expect(afterResults).toHaveLength(2);
    expect(afterResults.every((result) => result instanceof Promise)).toBe(true);
    await Promise.all(afterResults);
    expect(removed).toEqual([['user-uuid-1/persona-uuid-1/photo.png']]);
  });

  it('removes the persona photo from storage after the rows are gone', async () => {
    const { removed } = setup();
    const res = await del(PERSONA_ID);
    expect(res.status).toBe(200);
    await flushAfterCallbacks();
    expect(removed).toEqual([['user-uuid-1/persona-uuid-1/photo.png']]);
  });

  it('emits persona_deleted once as the user with counts and no sensitive data', async () => {
    setup();
    await del(PERSONA_ID);
    await vi.waitFor(() => expect(posthogMock.captureAs).toHaveBeenCalledTimes(1));
    expect(posthogMock.captureAs).toHaveBeenCalledWith(
      USER_ID,
      'persona_deleted',
      expect.objectContaining({
        user_id: USER_ID,
        persona_id: PERSONA_ID,
        schedulesDeleted: 2,
        slotsDeleted: 3,
      }),
    );
    expect(posthogMock.capture).not.toHaveBeenCalled();
    expect(trackApiEvent).not.toHaveBeenCalled();
    expect(posthogMock.captureAs.mock.calls[0]?.[0]).not.toBe('post-engineer-server');
    const props = posthogMock.captureAs.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(JSON.stringify(props)).not.toContain('photo.png');
  });

  it('uses the service client for OAuth callers (no cookie session)', async () => {
    const { client } = setup();
    const { createSupabaseServiceClient } = await import('@/lib/supabase/service');
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: USER_ID, personaIds: null, accessToken: 'oauth-token', isOAuth: true },
      error: null,
    } as never);
    const res = await del(PERSONA_ID);
    expect(res.status).toBe(200);
    expect(createSupabaseServiceClient).toHaveBeenCalled();
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });

  it('returns 404 PERSONA_NOT_FOUND for another user\u2019s persona and deletes nothing', async () => {
    const { deletes, tables } = setup();
    const res = await DELETE(
      new Request(`http://localhost/api/persona?personaId=${OTHER_PERSONA}`, { method: 'DELETE' }),
    );
    const body = (await res.json()) as { code: string };
    expect(res.status).toBe(404);
    expect(body.code).toBe('PERSONA_NOT_FOUND');
    expect(deletes).toEqual([]);
    expect(tables.personas).toHaveLength(2);
  });

  it('lets an API key delete any persona of its owner', async () => {
    const { deletes } = setup(baseTables(), undefined, true);
    const res = await del(PERSONA_ID);
    expect(res.status).toBe(200);
    expect(deletes).toContain('personas');
  });

  it('returns 429 when the rate limiter rejects the request', async () => {
    const { deletes } = setup();
    const limited = new Response(JSON.stringify({ success: false, errorType: 'RATE_LIMITED' }), {
      status: 429,
    });
    vi.mocked(applyRateLimit).mockResolvedValueOnce(limited as never);
    const res = await del(PERSONA_ID);
    expect(res.status).toBe(429);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.personaDelete, USER_ID);
    expect(deletes).toEqual([]);
  });

  it('returns 500 INTERNAL_ERROR when a cascade step fails, naming the step', async () => {
    const { deletes } = setup(baseTables(), 'schedules');
    const res = await del(PERSONA_ID);
    const body = (await res.json()) as { success: boolean; code: string };
    expect(res.status).toBe(500);
    expect(body.success).toBe(false);
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(logger.error).toHaveBeenCalledWith(
      '[api/persona] cascade delete failed at schedules',
      expect.anything(),
      expect.objectContaining({ persona_id: PERSONA_ID }),
    );
    expect(deletes).toEqual(['scheduled_posts', 'schedules']);
  });
});
