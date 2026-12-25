import { describe, expect, it, vi } from 'vitest';

import { backfillFailed, runDispatchBackfill, type BackfillOptions } from '@/lib/dispatch/backfill';
import type { WakeupClient } from '@/lib/dispatch/wakeup-client';
import { fakeSupabase, uuid, type FakeDb } from './backfill-fake';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const at = (offsetMs: number): string => new Date(NOW.getTime() + offsetMs).toISOString();

function seed(): FakeDb {
  let metricsVersion = 10;
  const db: FakeDb = {
    tables: {
      scheduled_posts: [
        { id: uuid(1), user_id: uuid(101), status: 'ready', dispatch_at: at(DAY), dispatch_version: 3, media_kind: 'upload', media_expires_at: at(2 * DAY) },
        { id: uuid(2), user_id: uuid(101), status: 'publishing', dispatch_at: at(-60_000), dispatch_version: 5, media_kind: 'image', media_expires_at: at(3 * DAY) },
        { id: uuid(3), user_id: uuid(102), status: 'awaiting_approval', dispatch_at: null, dispatch_version: 1, media_kind: 'image', media_expires_at: null },
        { id: uuid(4), user_id: uuid(101), status: 'published', published_at: at(-2 * DAY), dispatch_at: null, dispatch_version: 6, media_kind: 'image', media_expires_at: at(-DAY) },
        { id: uuid(5), user_id: uuid(102), status: 'published', published_at: at(-40 * DAY), dispatch_at: null, dispatch_version: 4, media_kind: 'upload', media_expires_at: null },
        { id: uuid(6), user_id: uuid(103), status: 'published', published_at: at(-DAY), dispatch_at: null, dispatch_version: 4, media_kind: 'upload', media_expires_at: null },
        { id: uuid(7), user_id: uuid(101), status: 'ready', dispatch_at: at(2 * DAY), dispatch_version: 1, media_kind: 'upload', media_expires_at: null },
      ],
      video_uploads: [
        { id: uuid(11), status: 'pending', expires_at: at(DAY) },
        { id: uuid(12), status: 'ready', expires_at: at(-DAY) },
        { id: uuid(13), status: 'consumed', expires_at: at(DAY) },
        { id: uuid(14), status: 'ready', expires_at: null },
      ],
      social_accounts: [
        { id: uuid(21), provider: 'instagram', needs_reconnect: false, token_expires_at: at(30 * DAY) },
        { id: uuid(22), provider: 'threads', needs_reconnect: false, token_expires_at: at(-DAY) },
        { id: uuid(23), provider: 'instagram', needs_reconnect: true, token_expires_at: at(30 * DAY) },
        { id: uuid(24), provider: 'youtube', needs_reconnect: false, token_expires_at: at(30 * DAY) },
      ],
      user_profiles: [
        { id: uuid(101), metrics_alarm_version: 0, metrics_alarm_set_at: null },
        { id: uuid(103), metrics_alarm_version: 0, metrics_alarm_set_at: null },
      ],
    },
    rpc(name, args) {
      if (name !== 'plan_metrics_alarm') return { data: null, error: { message: `unexpected rpc ${name}` } };
      metricsVersion += 1;
      const userId = String(args.p_user_id);
      const profile = db.tables.user_profiles?.find((row) => row.id === userId);
      if (profile !== undefined) profile.metrics_alarm_version = metricsVersion;
      const planned = userId === uuid(101) ? at(3 * DAY) : null;
      return { data: { outcome: 'planned', at: planned, version: metricsVersion }, error: null };
    },
  };
  return db;
}

function harness(db: FakeDb, failKey: string | null = null) {
  const { client, reads } = fakeSupabase(db);
  const set = vi.fn(async (key: string, _at: Date, _version: number) => {
    if (key === failKey) throw new Error('worker down');
  });
  const cancel = vi.fn(async (_key: string, _version: number) => undefined);
  const wakeup: WakeupClient = { set, cancel };
  const warn = vi.fn();
  const lines: string[] = [];
  const deps = {
    supabase: client as never,
    wakeup,
    clock: () => NOW,
    logger: { warn },
    log: (line: string) => lines.push(line),
  };
  return { deps, set, cancel, warn, lines, reads };
}

const RUN: BackfillOptions = { dryRun: false, batchSize: 100 };

describe('runDispatchBackfill', () => {
  it('sets every alarm the wake-up dispatcher needs, once per target', async () => {
    const db = seed();
    const h = harness(db);
    const report = await runDispatchBackfill(h.deps, RUN);

    const setCalls = h.set.mock.calls.map(([key, when, version]) => [key, when.toISOString(), version]);
    expect(setCalls).toEqual([
      [`slot:${uuid(1)}`, at(DAY), 3],
      [`slot:${uuid(2)}`, at(-60_000), 5],
      [`slot:${uuid(7)}`, at(2 * DAY), 1],
      [`media:video_upload:${uuid(11)}`, at(DAY), NOW.getTime() + DAY],
      [`media:video_upload:${uuid(12)}`, at(-DAY), NOW.getTime() - DAY],
      [`media:slot_image:${uuid(1)}`, at(2 * DAY), NOW.getTime() + 2 * DAY],
      [`media:slot_image:${uuid(2)}`, at(3 * DAY), NOW.getTime() + 3 * DAY],
      [`media:slot_image:${uuid(4)}`, at(-DAY), NOW.getTime() - DAY],
      [`token:${uuid(21)}`, at(20 * DAY), NOW.getTime() + 20 * DAY],
      [`token:${uuid(22)}`, at(0), NOW.getTime()],
      [`token:${uuid(24)}`, new Date(NOW.getTime() + 30 * DAY - 5 * 60 * 1000).toISOString(), NOW.getTime() + 30 * DAY - 5 * 60 * 1000],
      [`metrics:${uuid(101)}`, at(3 * DAY), 11],
    ]);
    expect(h.cancel.mock.calls).toEqual([[`metrics:${uuid(103)}`, 12]]);
    expect(report).toEqual({
      slots: { found: 3, scheduled: 3, cleared: 0, failed: 0 },
      uploads: { found: 2, scheduled: 2, cleared: 0, failed: 0 },
      slotImages: { found: 3, scheduled: 3, cleared: 0, failed: 0 },
      tokens: { found: 3, scheduled: 3, cleared: 0, failed: 0 },
      metrics: { found: 2, scheduled: 1, cleared: 1, failed: 0 },
    });
    expect(backfillFailed(report)).toBe(false);
    expect(db.tables.scheduled_posts?.find((row) => row.id === uuid(1))?.dispatch_set_at).toBe(NOW.toISOString());
    expect(db.tables.user_profiles?.find((row) => row.id === uuid(101))?.metrics_alarm_set_at).toBe(NOW.toISOString());
  });

  it('pages through every row in batches', async () => {
    const db = seed();
    const h = harness(db);
    const report = await runDispatchBackfill(h.deps, { dryRun: false, batchSize: 1 });
    expect(report.slots).toEqual({ found: 3, scheduled: 3, cleared: 0, failed: 0 });
    expect(report.metrics.found).toBe(2);
    expect(h.set).toHaveBeenCalledTimes(12);
    expect(h.lines).toContain('slots: 3 done so far');
  });

  it('gives the same alarms when run again', async () => {
    const db = seed();
    const first = harness(db);
    await runDispatchBackfill(first.deps, RUN);
    const second = harness(db);
    await runDispatchBackfill(second.deps, RUN);
    const keysAndVersions = (calls: unknown[][]) => calls.filter(([key]) => !String(key).startsWith('metrics:'));
    expect(keysAndVersions(second.set.mock.calls)).toEqual(keysAndVersions(first.set.mock.calls));
  });

  it('counts targets without touching an alarm or a row in a dry run', async () => {
    const db = seed();
    const h = harness(db);
    const report = await runDispatchBackfill(h.deps, { dryRun: true, batchSize: 2 });
    expect(h.set).not.toHaveBeenCalled();
    expect(h.cancel).not.toHaveBeenCalled();
    expect(report.slots).toEqual({ found: 3, scheduled: 0, cleared: 0, failed: 0 });
    expect(report.tokens.found).toBe(3);
    expect(report.metrics.found).toBe(2);
    expect(db.tables.scheduled_posts?.some((row) => 'dispatch_set_at' in row)).toBe(false);
    expect(db.tables.user_profiles?.every((row) => row.metrics_alarm_version === 0)).toBe(true);
  });

  it('counts an alarm the Worker refused as failed and carries on', async () => {
    const h = harness(seed(), `slot:${uuid(2)}`);
    const report = await runDispatchBackfill(h.deps, RUN);
    expect(report.slots).toEqual({ found: 3, scheduled: 2, cleared: 0, failed: 1 });
    expect(report.uploads.scheduled).toBe(2);
    expect(backfillFailed(report)).toBe(true);
    expect(h.warn).toHaveBeenCalledTimes(1);
  });

  it('seeds the native upload step of a ready slot before it sets the alarm', async () => {
    const slotId = uuid(31);
    const scheduleId = uuid(32);
    const db: FakeDb = {
      tables: {
        scheduled_posts: [
          {
            id: slotId,
            schedule_id: scheduleId,
            status: 'ready',
            slot_at: at(3 * DAY),
            media_kind: 'upload',
            media_ref: null,
            publish_outcomes: [],
            dispatch_at: at(3 * DAY),
            dispatch_version: 2,
          },
        ],
        schedules: [
          {
            id: scheduleId,
            providers: ['youtube', 'instagram'],
            youtube_account_ids: ['yt-1'],
            instagram_account_ids: ['ig-1'],
            facebook_account_ids: [],
            fanvue_account_ids: [],
          },
        ],
      },
      rpc: () => ({ data: null, error: { message: 'no rpc expected' } }),
    };
    const { client } = fakeSupabase(db);
    const seen: unknown[] = [];
    const set = vi.fn(async (_key: string, _at: Date, _version: number) => {
      seen.push(JSON.parse(JSON.stringify(db.tables.scheduled_posts?.[0]?.publish_outcomes ?? [])));
    });
    const deps = {
      supabase: client as never,
      wakeup: { set, cancel: vi.fn(async () => undefined) } as WakeupClient,
      clock: () => NOW,
      logger: { warn: vi.fn() },
      log: () => undefined,
    };

    await runDispatchBackfill(deps, RUN);

    expect(seen).toEqual([
      [
        {
          provider: 'youtube',
          accountId: 'yt-1',
          video: '',
          status: 'scheduled_pending',
          attempts: 0,
          code: null,
          requiresUser: false,
          notice: null,
          error: null,
          retryAt: null,
          nextEventAt: NOW.toISOString(),
        },
        {
          provider: 'instagram',
          accountId: 'ig-1',
          video: '',
          status: 'scheduled_pending',
          attempts: 0,
          code: null,
          requiresUser: false,
          notice: null,
          error: null,
          retryAt: null,
        },
      ],
    ]);
    expect(set).toHaveBeenCalledWith(`slot:${slotId}`, new Date(at(3 * DAY)), 2);
  });

  it('stops when a table cannot be read', async () => {
    const db = { ...seed(), failOn: 'video_uploads' };
    const h = harness(db);
    await expect(runDispatchBackfill(h.deps, RUN)).rejects.toThrow('uploads backfill read failed: video_uploads is down');
  });
});
