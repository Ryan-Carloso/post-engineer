import { beforeEach, describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/storage/r2-objects', async () => (await import('@/test/r2-objects-mock')).r2ObjectsMock());

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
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

function slot(overrides: Partial<ScheduleCancelSlot>): ScheduleCancelSlot {
  return {
    id: 'slot-1',
    status: 'ready',
    mediaKind: null,
    mediaRef: null,
    thumbnailUploadId: null,
    ...overrides,
  };
}

const UPLOADS = [
  { id: 'upload-id-1', user_id: USER, storage_path: `${USER}/direct-uploads/a.mp4` },
  { id: 'thumb-id-1', user_id: USER, storage_path: `${USER}/direct-uploads/t.jpg` },
];

function fakeServiceClient(
  uploads: Array<{ id: string; user_id: string; storage_path: string }> = UPLOADS,
) {
  const from = vi.fn((table: string) => {
    if (table !== 'video_uploads') return { storage: { from: vi.fn() } } as never;
    return {
      select: () => ({
        eq: (_column: string, id: string) => ({
          maybeSingle: async () => ({ data: uploads.find((row) => row.id === id) ?? null, error: null }),
        }),
      }),
    } as never;
  });
  return { from } as never;
}

describe('removeCancelledMedia', () => {
  beforeEach(() => {
    imageRemove.mockReset();
    imageRemove.mockImplementation(async () => ({ error: null }));
    uploadStorageRemove.mockReset();
    uploadStorageRemove.mockImplementation(async () => ({ error: null }));
    uploadStorageCalls.length = 0;
  });

  it('removes the image, the stored video and the thumbnail of cancelled posts right away', async () => {
    const client = fakeServiceClient();

    await removeCancelledMedia(
      client,
      [
        slot({ id: 's1', mediaKind: 'image', mediaRef: `scheduled-media/${USER}/a.jpg` }),
        slot({ id: 's2', mediaKind: 'upload', mediaRef: 'upload-id-1', thumbnailUploadId: 'thumb-id-1' }),
        slot({ id: 's3' }),
      ],
      USER,
    );

    expect(imageRemove).toHaveBeenCalledTimes(1);
    expect(imageRemove).toHaveBeenCalledWith('uploads', [`scheduled-media/${USER}/a.jpg`]);
    expect(uploadStorageCalls).toEqual([[`${USER}/direct-uploads/a.mp4`], [`${USER}/direct-uploads/t.jpg`]]);
  });

  it('never removes a foreign or dot-segment path, even on an image post', async () => {
    const client = fakeServiceClient();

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
    const client = fakeServiceClient();

    await removeCancelledMedia(client, [slot({ id: 's1' })], USER);
    await removeCancelledMedia(client, [], USER);

    expect(imageRemove).not.toHaveBeenCalled();
    expect(uploadStorageCalls).toEqual([]);
  });

  it('logs per post and resolves when the removal fails', async () => {
    imageRemove.mockImplementation(async () => ({ error: { message: 'bucket gone' } }));
    const client = fakeServiceClient();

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
  });
});
