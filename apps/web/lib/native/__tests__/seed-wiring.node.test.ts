import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => client.current }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { fakeSupabase, uuid } from '@/lib/dispatch/__tests__/backfill-fake';
import { logger } from '@/lib/logger';
import { createNativeSeedStore, seedNativeSlot, seedNativeSlots } from '@/lib/native/seed-wiring';

const SLOT_ID = uuid(1);
const SCHEDULE_ID = uuid(2);
const UPLOAD_ID = uuid(3);
const SLOT_AT = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();

type Row = Record<string, unknown>;

function schedule(overrides: Row = {}): Row {
  return {
    id: SCHEDULE_ID,
    providers: ['youtube', 'instagram'],
    youtube_account_ids: ['yt-1'],
    instagram_account_ids: ['ig-1'],
    facebook_account_ids: [],
    fanvue_account_ids: [],
    ...overrides,
  };
}

function slotRow(overrides: Row = {}): Row {
  return {
    id: SLOT_ID,
    schedule_id: SCHEDULE_ID,
    status: 'ready',
    slot_at: SLOT_AT,
    media_kind: 'upload',
    media_ref: UPLOAD_ID,
    publish_outcomes: [],
    ...overrides,
  };
}

function harness(slot: Row = slotRow(), upload: Row = { id: UPLOAD_ID, status: 'ready' }) {
  const db = fakeSupabase({
    tables: { scheduled_posts: [slot], schedules: [schedule()], video_uploads: [upload] },
    rpc: () => ({ data: null, error: { message: 'no rpc expected' } }),
  });
  client.current = db.client;
  return { slot, db };
}

describe('the native seed store', () => {
  it('reads the slot, its accounts and the stored upload', async () => {
    const { db } = harness();
    const target = await createNativeSeedStore(db.client as never).readTarget(SLOT_ID);

    expect(target?.slot).toMatchObject({ status: 'ready', slotAt: SLOT_AT, mediaKind: 'upload', mediaStored: true });
    expect(target?.accounts).toEqual([
      { provider: 'youtube', accountId: 'yt-1' },
      { provider: 'instagram', accountId: 'ig-1' },
    ]);
  });

  it('reports media that is still uploading as not stored', async () => {
    const { db } = harness(slotRow(), { id: UPLOAD_ID, status: 'pending' });
    const target = await createNativeSeedStore(db.client as never).readTarget(SLOT_ID);

    expect(target?.slot.mediaStored).toBe(false);
  });

  it('reports a legacy storage-path media_ref as not stored without trusting a matching upload row', async () => {
    const { db } = harness(slotRow({ media_ref: 'review-demo/1.mp4' }), { id: 'review-demo/1.mp4', status: 'ready' });
    const target = await createNativeSeedStore(db.client as never).readTarget(SLOT_ID);

    expect(target?.slot.mediaStored).toBe(false);
  });

  it('returns null for a slot that is gone', async () => {
    const { db } = harness(slotRow({ id: uuid(9) }));

    expect(await createNativeSeedStore(db.client as never).readTarget(SLOT_ID)).toBeNull();
  });

  it('appends the seeded outcomes to the ones the slot already carries', async () => {
    const stored = { provider: 'instagram', accountId: 'ig-1', video: 'image.jpg', status: 'retrying' };
    const slot = slotRow({ publish_outcomes: [stored] });
    const { db } = harness(slot);

    await createNativeSeedStore(db.client as never).appendOutcomes(SLOT_ID, [
      { provider: 'youtube', accountId: 'yt-1', video: '', status: 'scheduled_pending', attempts: 0, code: null, requiresUser: false, notice: null, error: null, retryAt: null },
    ]);

    expect(slot.publish_outcomes).toEqual([
      stored,
      { provider: 'youtube', accountId: 'yt-1', video: '', status: 'scheduled_pending', attempts: 0, code: null, requiresUser: false, notice: null, error: null, retryAt: null },
    ]);
  });
});

describe('seedNativeSlot', () => {
  beforeEach(() => {
    vi.stubEnv('PUBLISH_DISPATCH', 'wakeup');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('seeds the native upload step and marks the alarm account as still to publish', async () => {
    const { slot } = harness();

    expect(await seedNativeSlot(SLOT_ID)).toBe('seeded');
    const written = slot.publish_outcomes as Array<Record<string, unknown>>;
    expect(written).toHaveLength(2);
    expect(written[0]).toMatchObject({ provider: 'youtube', accountId: 'yt-1', video: '', status: 'scheduled_pending' });
    expect(Date.parse(String(written[0]?.nextEventAt))).toBeLessThanOrEqual(Date.now());
    expect(Date.parse(String(written[0]?.nextEventAt))).toBeGreaterThan(Date.now() - 60_000);
    expect(written[1]).toMatchObject({ provider: 'instagram', accountId: 'ig-1', video: '', status: 'scheduled_pending' });
    expect(written[1]).not.toHaveProperty('nextEventAt');
  });

  it('does nothing for a slot that waits for approval', async () => {
    const { slot } = harness(slotRow({ status: 'awaiting_approval' }));

    expect(await seedNativeSlot(SLOT_ID)).toBe('unchanged');
    expect(slot.publish_outcomes).toEqual([]);
  });

  it('is safe to run again', async () => {
    const { slot } = harness();

    expect(await seedNativeSlot(SLOT_ID)).toBe('seeded');
    const afterFirst = JSON.parse(JSON.stringify(slot.publish_outcomes));
    expect(await seedNativeSlot(SLOT_ID)).toBe('unchanged');
    expect(slot.publish_outcomes).toEqual(afterFirst);
  });

  it('does nothing without the wake-up dispatch, which has no alarm to set', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'interval');
    const { slot } = harness();

    expect(await seedNativeSlot(SLOT_ID)).toBe('skipped');
    expect(slot.publish_outcomes).toEqual([]);
  });

  it('reports a failed write instead of failing the request that made the slot publishable', async () => {
    const { db } = harness();
    db.client.from = vi.fn(() => {
      throw new Error('scheduled_posts is down');
    }) as never;

    expect(await seedNativeSlot(SLOT_ID)).toBe('failed');
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('[native]'), expect.objectContaining({ slotId: SLOT_ID }));
  });

  it('seeds a batch of slots once each', async () => {
    const { slot } = harness();

    expect(await seedNativeSlots([SLOT_ID, SLOT_ID])).toEqual(['seeded']);
    expect(slot.publish_outcomes).toHaveLength(2);
  });

  function batchHarness(count: number, failOn?: string) {
    const slots = Array.from({ length: count }, (_, index) =>
      slotRow({ id: uuid(100 + index), schedule_id: uuid(200 + index), media_ref: uuid(300 + index) }));
    const tables = {
      scheduled_posts: slots,
      schedules: slots.map((slot) => schedule({ id: slot.schedule_id })),
      video_uploads: slots.map((slot): Row => ({ id: slot.media_ref, status: 'ready' })),
    };
    const db = fakeSupabase({ tables, rpc: () => ({ data: null, error: { message: 'no rpc expected' } }), failOn });
    client.current = db.client;
    return { slots, tables, db, ids: slots.map((slot) => String(slot.id)) };
  }

  it('reads a batch with one request per table, however many slots it has', async () => {
    const { slots, db, ids } = batchHarness(20);
    slots.forEach((slot) => { slot.status = 'awaiting_approval'; });

    expect(await seedNativeSlots(ids)).toEqual(ids.map(() => 'unchanged'));
    expect([...db.reads].sort()).toEqual(['scheduled_posts', 'schedules', 'video_uploads']);
  });

  it('keeps an outcome that lands between the batch read and the write', async () => {
    const { slots, db, ids } = batchHarness(2);
    const landed = { provider: 'instagram', accountId: 'ig-9', video: 'a.mp4', status: 'published' };
    const from = db.client.from;
    let slotReads = 0;
    db.client.from = (table: string) => {
      if (table === 'scheduled_posts' && ++slotReads === 2) Object.assign(slots[0] ?? {}, { publish_outcomes: [landed] });
      return from(table);
    };

    expect(await seedNativeSlots(ids)).toEqual(['seeded', 'seeded']);
    expect(slots[0]?.publish_outcomes).toHaveLength(3);
    expect(slots[0]?.publish_outcomes).toContainEqual(landed);
  });

  it('fails only the slot whose row is malformed', async () => {
    const { slots, ids } = batchHarness(3);
    Object.assign(slots[1] ?? {}, { slot_at: null });

    expect(await seedNativeSlots(ids)).toEqual(['seeded', 'failed', 'seeded']);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('[native]'), expect.objectContaining({ slotId: ids[1] }));
  });

  it.each(['scheduled_posts', 'schedules', 'video_uploads'])('reports every slot failed when the %s batch read fails', async (table) => {
    const { slots, ids } = batchHarness(3, table);

    expect(await seedNativeSlots(ids)).toEqual(['failed', 'failed', 'failed']);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('[native]'), {
      slotId: ids.join(','),
      error: expect.stringContaining(`${table} is down`),
    });
    expect(slots.every((slot) => Array.isArray(slot.publish_outcomes) && slot.publish_outcomes.length === 0)).toBe(true);
  });

  it('treats missing rows as the single-slot path does', async () => {
    const { tables, ids } = batchHarness(4);
    tables.scheduled_posts.splice(0, 1);
    tables.schedules.splice(1, 1);
    tables.video_uploads.splice(2, 1);

    const batch = await seedNativeSlots(ids);
    expect(batch).toEqual(['missing', 'unchanged', 'unchanged', 'seeded']);
    expect(await Promise.all(ids.slice(0, 3).map(seedNativeSlot))).toEqual(batch.slice(0, 3));
  });
});
