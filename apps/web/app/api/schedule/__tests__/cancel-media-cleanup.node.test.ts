import { beforeEach, describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/storage/r2-objects', async () => (await import('@/test/r2-objects-mock')).r2ObjectsMock());

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const syncSlotMediaExpiry = vi.hoisted(() => vi.fn(async (_slotId: string) => 'scheduled' as const));

vi.mock('@/lib/dispatch/media-expiry', () => ({
  syncSlotMediaExpiry: (slotId: string) => syncSlotMediaExpiry(slotId),
}));

const syncSlotDispatch = vi.hoisted(() => vi.fn(async (_slotId: string) => 'cancelled'));

vi.mock('@/lib/dispatch/dispatch', () => ({
  syncSlotDispatch: (slotId: string) => syncSlotDispatch(slotId),
}));

const uploadStorageRemove = vi.hoisted(() =>
  vi.fn(async (_paths: string[]): Promise<{ error: { message: string } | null }> => ({ error: null })),
);
const imageRemove = vi.hoisted(() =>
  vi.fn(async (_area: string, _paths: string[]): Promise<{ error: { message: string } | null }> => ({ error: null })),
);

vi.mock('@/lib/storage/media-store', () => ({
  removeMedia: (area: string, paths: string[]) => imageRemove(area, paths),
}));
const uploadStorageCalls = vi.hoisted(() => [] as string[][]);

vi.mock('@/lib/videos/upload-storage', () => ({
  createVideoUploadStorage: () => ({
    remove: async (paths: string[]) => {
      uploadStorageCalls.push(paths);
      return uploadStorageRemove(paths);
    },
  }),
}));

import { logger } from '@/lib/logger';
import { removeCancelledMedia } from '../cancel-media-cleanup';
import type { ScheduleCancelSlot } from '../cancel-slots';

const USER = 'user-1';

const SCHEDULE_ID = '11111111-1111-4111-8111-111111111111';
const SLOT_AT = '2026-12-11T10:07:30.000Z';

function slot(overrides: Partial<ScheduleCancelSlot>): ScheduleCancelSlot {
  return {
    id: 'slot-1',
    status: 'ready',
    scheduleId: SCHEDULE_ID,
    slotAt: SLOT_AT,
    mediaKind: null,
    mediaRef: null,
    mediaRefs: [],
    thumbnailUploadId: null,
    ...overrides,
  };
}

const UPLOADS = [
  { id: '00000000-0000-4000-8000-0000000000a1', user_id: USER, storage_path: `${USER}/direct-uploads/a.mp4` },
  { id: '00000000-0000-4000-8000-0000000000a2', user_id: USER, storage_path: `${USER}/direct-uploads/t.jpg` },
];

function fakeServiceClient(
  uploads: Array<{ id: string; user_id: string; storage_path: string }> = UPLOADS,
  sharing: { data: Array<{ id: string }> | null; error: { message: string } | null } = { data: [], error: null },
) {
  const requeued: Array<{ patch: Record<string, unknown>; options: Record<string, unknown> }> = [];
  const sharedChain = {
    eq: () => sharedChain,
    neq: () => sharedChain,
    or: () => sharedChain,
    limit: async () => sharing,
  };
  const from = vi.fn((table: string) => {
    if (table === 'scheduled_posts') {
      return {
        select: () => sharedChain,
        upsert: async (patch: Record<string, unknown>, options: Record<string, unknown>) => {
          requeued.push({ patch, options });
          return { error: null };
        },
      } as never;
    }
    if (table !== 'video_uploads') throw new Error(`unexpected table ${table}`);
    return {
      select: () => ({
        eq: (_column: string, id: string) => ({
          maybeSingle: async () => ({ data: uploads.find((row) => row.id === id) ?? null, error: null }),
        }),
      }),
    } as never;
  });
  return { client: { from } as never, requeued };
}

describe('removeCancelledMedia', () => {
  beforeEach(() => {
    imageRemove.mockReset();
    imageRemove.mockImplementation(async () => ({ error: null }));
    uploadStorageRemove.mockReset();
    uploadStorageRemove.mockImplementation(async () => ({ error: null }));
    uploadStorageCalls.length = 0;
    syncSlotMediaExpiry.mockClear();
    syncSlotDispatch.mockClear();
  });

  it('removes the image, the stored video and the thumbnail of cancelled posts right away', async () => {
    const { client } = fakeServiceClient();

    await removeCancelledMedia(
      client,
      [
        slot({ id: 's1', mediaKind: 'image', mediaRef: `scheduled-media/${USER}/a.jpg` }),
        slot({ id: 's2', mediaKind: 'upload', mediaRef: '00000000-0000-4000-8000-0000000000a1', thumbnailUploadId: '00000000-0000-4000-8000-0000000000a2' }),
        slot({ id: 's3' }),
      ],
      USER,
    );

    expect(imageRemove).toHaveBeenCalledTimes(1);
    expect(imageRemove).toHaveBeenCalledWith('uploads', [`scheduled-media/${USER}/a.jpg`]);
    expect(uploadStorageCalls).toEqual([[`${USER}/direct-uploads/a.mp4`], [`${USER}/direct-uploads/t.jpg`]]);
  });

  it('removes every upload of a cancelled carousel slot', async () => {
    const { client } = fakeServiceClient([
      { id: '00000000-0000-4000-8000-0000000000a1', user_id: USER, storage_path: `${USER}/direct-uploads/a.mp4` },
      { id: '00000000-0000-4000-8000-0000000000a3', user_id: USER, storage_path: `${USER}/direct-uploads/c.jpg` },
    ]);

    await removeCancelledMedia(
      client,
      [
        slot({
          id: 's1',
          mediaKind: 'upload',
          mediaRef: '00000000-0000-4000-8000-0000000000a1',
          mediaRefs: ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a3'],
        }),
      ],
      USER,
    );

    expect(uploadStorageCalls).toEqual([[`${USER}/direct-uploads/a.mp4`], [`${USER}/direct-uploads/c.jpg`]]);
  });

  it('never removes a foreign or dot-segment path, even on an image post', async () => {
    const { client } = fakeServiceClient();

    await removeCancelledMedia(
      client,
      [
        slot({ id: 's1', mediaKind: 'image', mediaRef: 'scheduled-media/user-2/a.jpg' }),
        slot({ id: 's2', mediaKind: 'image', mediaRef: 'scheduled-media/user-1/../../user-2/a.jpg' }),
        slot({ id: 's3', mediaKind: 'image', mediaRef: 'scheduled-media/user-1/./a.jpg' }),
        slot({ id: 's4', mediaKind: 'image', mediaRef: 'scheduled-media/user-1//a.jpg' }),
        slot({ id: 's5', mediaKind: 'image', mediaRef: 'other/a.jpg' }),
        slot({ id: 's6', mediaKind: 'image', mediaRef: `scheduled-media/${USER}/ok.jpg` }),
      ],
      USER,
    );

    expect(imageRemove).toHaveBeenCalledTimes(1);
    expect(imageRemove).toHaveBeenCalledWith('uploads', [`scheduled-media/${USER}/ok.jpg`]);
  });

  it('touches no storage when the cancelled posts hold nothing', async () => {
    const { client, requeued } = fakeServiceClient();

    await removeCancelledMedia(client, [slot({ id: 's1' })], USER);
    await removeCancelledMedia(client, [], USER);

    expect(imageRemove).not.toHaveBeenCalled();
    expect(uploadStorageCalls).toEqual([]);
    expect(requeued).toEqual([]);
  });

  it('writes a tombstone the sweep can find when the storage refused to purge', async () => {
    imageRemove.mockImplementation(async () => ({ error: { message: 'bucket gone' } }));
    const { client, requeued } = fakeServiceClient();

    await expect(
      removeCancelledMedia(
        client,
        [slot({ id: 's1', mediaKind: 'image', mediaRef: `scheduled-media/${USER}/a.jpg` })],
        USER,
      ),
    ).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith('[api/schedule] cancel could not remove stored media', null, {
      slotId: 's1',
    });
    expect(requeued).toHaveLength(1);
    expect(requeued[0]?.options).toEqual({ onConflict: 'id' });
    expect(requeued[0]?.patch).toMatchObject({
      id: 's1',
      schedule_id: SCHEDULE_ID,
      user_id: USER,
      slot_at: SLOT_AT,
      status: 'cancelled',
      media_kind: 'image',
      media_ref: `scheduled-media/${USER}/a.jpg`,
      thumbnail_upload_id: null,
    });
    expect(typeof requeued[0]?.patch.media_expires_at).toBe('string');
    expect(syncSlotDispatch).toHaveBeenCalledWith('s1');
    expect(syncSlotMediaExpiry).toHaveBeenCalledWith('s1');
  });

  it('re-creates the row the cancel already deleted, so the retry does not depend on it surviving', async () => {
    imageRemove.mockImplementation(async () => ({ error: { message: 'bucket gone' } }));
    const { client, requeued } = fakeServiceClient();

    await removeCancelledMedia(
      client,
      [slot({ id: 'gone-slot', mediaKind: 'image', mediaRef: `scheduled-media/${USER}/gone.jpg` })],
      USER,
    );

    expect(requeued).toHaveLength(1);
    expect(requeued[0]?.patch).toMatchObject({ id: 'gone-slot', status: 'cancelled' });
    expect(requeued[0]?.options).toEqual({ onConflict: 'id' });
  });

  it('writes the tombstone when the stored video cannot be removed', async () => {
    uploadStorageRemove.mockImplementation(async () => ({ error: { message: 'bucket busy' } }));
    const { client, requeued } = fakeServiceClient();

    await removeCancelledMedia(
      client,
      [slot({ id: 's1', mediaKind: 'upload', mediaRef: '00000000-0000-4000-8000-0000000000a1', thumbnailUploadId: '00000000-0000-4000-8000-0000000000a2' })],
      USER,
    );

    expect(requeued).toHaveLength(1);
    expect(requeued[0]?.patch).toMatchObject({
      id: 's1',
      status: 'cancelled',
      media_kind: 'upload',
      media_ref: '00000000-0000-4000-8000-0000000000a1',
      thumbnail_upload_id: '00000000-0000-4000-8000-0000000000a2',
    });
    expect(typeof requeued[0]?.patch.media_expires_at).toBe('string');
    expect(syncSlotMediaExpiry).toHaveBeenCalledWith('s1');
  });

  it('keeps a file another post still uses, without a tombstone', async () => {
    const { client, requeued } = fakeServiceClient(UPLOADS, { data: [{ id: 'other' }], error: null });

    await removeCancelledMedia(
      client,
      [
        slot({ id: 's1', mediaKind: 'upload', mediaRef: UPLOADS[0].id, thumbnailUploadId: UPLOADS[1].id }),
        slot({ id: 's2', mediaKind: 'image', mediaRef: `scheduled-media/${USER}/a.jpg` }),
      ],
      USER,
    );

    expect(uploadStorageCalls).toEqual([]);
    expect(imageRemove).not.toHaveBeenCalled();
    expect(requeued).toEqual([]);
  });

  it('keeps the file and writes the tombstone when the shared check fails', async () => {
    const { client, requeued } = fakeServiceClient(UPLOADS, { data: null, error: { message: 'db down' } });

    await removeCancelledMedia(client, [slot({ id: 's1', mediaKind: 'upload', mediaRef: UPLOADS[0].id })], USER);

    expect(uploadStorageCalls).toEqual([]);
    expect(requeued).toHaveLength(1);
    expect(requeued[0]?.patch).toMatchObject({ id: 's1', status: 'cancelled', media_ref: UPLOADS[0].id });
  });

  it('leaves the row alone when the purge went through', async () => {
    const { client, requeued } = fakeServiceClient();

    await removeCancelledMedia(
      client,
      [slot({ id: 's1', mediaKind: 'image', mediaRef: `scheduled-media/${USER}/a.jpg` })],
      USER,
    );

    expect(imageRemove).toHaveBeenCalledTimes(1);
    expect(requeued).toEqual([]);
    expect(syncSlotDispatch).not.toHaveBeenCalled();
    expect(syncSlotMediaExpiry).not.toHaveBeenCalled();
  });
});
