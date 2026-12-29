import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/storage/r2-objects', async () => (await import('@/test/r2-objects-mock')).r2ObjectsMock());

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

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { logger } from '@/lib/logger';
import { expireSlotMedia, sweepExpiredSlotMedia } from '@/lib/publisher/slot-media-sweep';

const SLOT_MEDIA_SWEEP_LIMIT = 50;

const CLEARED = {
  media_expires_at: null,
  media_kind: null,
  media_ref: null,
  media_refs: [],
  media_content_type: null,
  thumbnail_upload_id: null,
};

const USER = 'user-1';
const UPLOAD_ID = '00000000-0000-4000-8000-0000000000a1';
const THUMBNAIL_ID = '00000000-0000-4000-8000-0000000000a2';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const UPLOAD_PATH = `${USER}/direct-uploads/up-1.mp4`;
const THUMBNAIL_PATH = `${USER}/direct-uploads/th-1.jpg`;

interface Row {
  id: string;
  user_id: string | null;
  status: string;
  media_kind: string | null;
  media_ref: string | null;
  media_refs?: string[];
  thumbnail_upload_id: string | null;
}

function row(id: string, ref = `scheduled-media/${USER}/${id}.jpg`, status = 'published'): Row {
  return { id, user_id: USER, status, media_kind: 'image', media_ref: ref, thumbnail_upload_id: null };
}

function uploadRow(id: string, thumbnailUploadId: string | null = null, status = 'published'): Row {
  return { id, user_id: USER, status, media_kind: 'upload', media_ref: UPLOAD_ID, thumbnail_upload_id: thumbnailUploadId };
}

interface UploadRecord {
  id: string;
  user_id: string;
  storage_path: string;
}

interface Options {
  listError?: { message: string };
  clearError?: { message: string };
  uploads?: UploadRecord[];
  uploadError?: { message: string };
  sharedRef?: string;
}

function fakeClient(rows: Row[], options: Options = {}) {
  const calls: Array<[string, unknown[]]> = [];
  const uploads = options.uploads ?? [
    { id: UPLOAD_ID, user_id: USER, storage_path: UPLOAD_PATH },
    { id: THUMBNAIL_ID, user_id: USER, storage_path: THUMBNAIL_PATH },
  ];
  const listedStatuses = () => {
    const statusFilter = calls.find(([method, args]) => method === 'in' && args[0] === 'status');
    return statusFilter === undefined ? [] : (statusFilter[1][1] as string[]);
  };
  const matchesStatus = (candidate: Row) => listedStatuses().includes(candidate.status);
  const selectChain = {
    eq: (...args: unknown[]) => (calls.push(['eq', args]), selectChain),
    in: (...args: unknown[]) => (calls.push(['in', args]), selectChain),
    lte: (...args: unknown[]) => (calls.push(['lte', args]), selectChain),
    order: (...args: unknown[]) => (calls.push(['order', args]), selectChain),
    maybeSingle: async () => {
      const idFilter = calls.find(([method, args]) => method === 'eq' && args[0] === 'id');
      const match = rows.find(
        (candidate) => idFilter !== undefined && candidate.id === idFilter[1][1] && matchesStatus(candidate),
      );
      return { data: options.listError === undefined ? (match ?? null) : null, error: options.listError ?? null };
    },
    limit: async (count: number) => {
      calls.push(['limit', [count]]);
      const listed = rows.filter(matchesStatus);
      return { data: options.listError === undefined ? listed.slice(0, count) : null, error: options.listError ?? null };
    },
  };
  let lastUploadId: string | null = null;
  const uploadChain = {
    eq: (...args: unknown[]) => {
      calls.push(['upload.eq', args]);
      lastUploadId = typeof args[1] === 'string' ? args[1] : null;
      return uploadChain;
    },
    maybeSingle: async () => {
      const match = uploads.find((candidate) => candidate.id === lastUploadId);
      return { data: match ?? null, error: options.uploadError ?? null };
    },
  };
  let lastOrFilter = '';
  const sharedChain = {
    eq: () => sharedChain,
    neq: () => sharedChain,
    or: (filter: string) => {
      lastOrFilter = filter;
      return sharedChain;
    },
    limit: async () => ({
      data: options.sharedRef !== undefined && lastOrFilter.includes(options.sharedRef) ? [{ id: 'other-slot' }] : [],
      error: null,
    }),
  };
  const updates: Array<Record<string, unknown>> = [];
  const updateChain = (patch: Record<string, unknown>) => {
    const chain = {
      eq: (...args: unknown[]) => (calls.push(['update.eq', args]), chain),
      lte: async (...args: unknown[]) => {
        calls.push(['update.lte', args]);
        updates.push(patch);
        return { error: options.clearError ?? null };
      },
    };
    return chain;
  };
  const client = {
    from: vi.fn((table: string) => ({
      select: vi.fn((columns: string) => {
        if (table === 'video_uploads') return uploadChain;
        return columns === 'id' ? sharedChain : selectChain;
      }),
      update: vi.fn(updateChain),
    })),
  };
  return { client, calls, updates };
}

describe('sweepExpiredSlotMedia', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    uploadStorageCalls.length = 0;
    imageRemove.mockReset();
    imageRemove.mockImplementation(async () => ({ error: null }));
    uploadStorageRemove.mockReset();
    uploadStorageRemove.mockImplementation(async () => ({ error: null }));
  });

  it('selects only posts that finished, oldest expiry first, capped per tick, and never filters on the media kind', async () => {
    const rows = Array.from({ length: SLOT_MEDIA_SWEEP_LIMIT + 1 }, (_, index) => row(`s${index}`));
    const { client, calls } = fakeClient(rows);

    const removed = await sweepExpiredSlotMedia(client as never, NOW);

    expect(removed).toBe(SLOT_MEDIA_SWEEP_LIMIT);
    expect(imageRemove).toHaveBeenCalledTimes(SLOT_MEDIA_SWEEP_LIMIT);
    expect(calls).toEqual(
      expect.arrayContaining([
        ['in', ['status', ['published', 'failed', 'cancelled', 'expired']]],
        ['lte', ['media_expires_at', NOW.toISOString()]],
        ['order', ['media_expires_at', { ascending: true }]],
        ['order', ['id', { ascending: true }]],
        ['limit', [SLOT_MEDIA_SWEEP_LIMIT]],
      ]),
    );
    expect(calls.some(([method, args]) => method === 'eq' && args[0] === 'media_kind')).toBe(false);
  });

  it('removes a slot image, then clears media_expires_at only while it is still expired', async () => {
    const { client, calls, updates } = fakeClient([row('s1')]);

    expect(await sweepExpiredSlotMedia(client as never, NOW)).toBe(1);

    expect(imageRemove).toHaveBeenCalledWith('uploads', [`scheduled-media/${USER}/s1.jpg`]);
    expect(calls).toEqual(
      expect.arrayContaining([
        ['update.eq', ['id', 's1']],
        ['update.lte', ['media_expires_at', NOW.toISOString()]],
      ]),
    );
    expect(updates).toEqual([CLEARED]);
  });

  it('removes the stored video and the thumbnail of a finished post', async () => {
    const { client, updates } = fakeClient([uploadRow('s1', THUMBNAIL_ID)]);

    expect(await sweepExpiredSlotMedia(client as never, NOW)).toBe(1);

    expect(uploadStorageCalls).toEqual([[UPLOAD_PATH], [THUMBNAIL_PATH]]);
    expect(updates).toEqual([CLEARED]);
  });

  it('closes the window without querying video_uploads when media_ref is a legacy storage path', async () => {
    const legacy = { ...uploadRow('s1'), media_ref: 'review-demo/1.mp4' };
    const { client, calls, updates } = fakeClient([legacy]);

    expect(await sweepExpiredSlotMedia(client as never, NOW)).toBe(1);
    expect(calls.some(([method, args]) => method === 'upload.eq' && args[1] === 'review-demo/1.mp4')).toBe(false);
    expect(uploadStorageCalls).toEqual([]);
    expect(updates).toEqual([CLEARED]);
    expect(logger.warn).toHaveBeenCalledWith(
      '[scheduler/slot-media-sweep] upload ref is not an upload id; stored object not removed',
      { upload_id: 'review-demo/1.mp4' },
    );
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('keeps a carousel extra image another live slot still references in media_refs', async () => {
    const primary = `scheduled-media/${USER}/s1.jpg`;
    const shared = `scheduled-media/${USER}/shared.jpg`;
    const own = { ...row('s1', primary), media_refs: [primary, shared] };
    const { client, updates } = fakeClient([own], { sharedRef: shared });

    expect(await sweepExpiredSlotMedia(client as never, NOW)).toBe(1);
    expect(imageRemove).toHaveBeenCalledTimes(1);
    expect(imageRemove).toHaveBeenCalledWith('uploads', [primary]);
    expect(updates).toEqual([CLEARED]);
  });

  it('leaves an upload owned by somebody else untouched but still closes the window', async () => {
    const { client, updates } = fakeClient([uploadRow('s1')], {
      uploads: [{ id: UPLOAD_ID, user_id: 'someone-else', storage_path: UPLOAD_PATH }],
    });

    expect(await sweepExpiredSlotMedia(client as never, NOW)).toBe(1);
    expect(uploadStorageCalls).toEqual([]);
    expect(updates).toEqual([CLEARED]);
  });

  it('leaves an upload untouched when the post has no owner to compare against', async () => {
    const ownerless = { ...uploadRow('s1'), user_id: null };
    const { client, updates } = fakeClient([ownerless]);

    expect(await sweepExpiredSlotMedia(client as never, NOW)).toBe(1);
    expect(uploadStorageCalls).toEqual([]);
    expect(updates).toEqual([CLEARED]);
  });

  it('purges the media of a slot whose access lapsed, not only published or cancelled ones', async () => {
    const { client, updates } = fakeClient([row('s1', undefined, 'expired'), uploadRow('s2', null, 'expired')]);

    expect(await sweepExpiredSlotMedia(client as never, NOW)).toBe(2);
    expect(imageRemove).toHaveBeenCalledWith('uploads', [`scheduled-media/${USER}/s1.jpg`]);
    expect(uploadStorageCalls).toEqual([[UPLOAD_PATH]]);
    expect(updates).toEqual([CLEARED, CLEARED]);
  });

  it('keeps the post for the next tick when an upload lookup fails', async () => {
    const { client, updates } = fakeClient([uploadRow('s1')], { uploadError: { message: 'db down' } });

    expect(await sweepExpiredSlotMedia(client as never, NOW)).toBe(0);
    expect(updates).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      '[scheduler/slot-media-sweep] upload lookup failed',
      { message: 'db down' },
      { upload_id: UPLOAD_ID },
    );
  });

  it('retries a failed storage delete once', async () => {
    imageRemove.mockResolvedValueOnce({ error: { message: 'bucket busy' } });
    const { client } = fakeClient([row('s1')]);

    expect(await sweepExpiredSlotMedia(client as never, NOW)).toBe(1);
    expect(imageRemove).toHaveBeenCalledTimes(2);
  });

  it('logs and keeps the post for the next tick when the delete fails twice', async () => {
    imageRemove.mockResolvedValue({ error: { message: 'bucket busy' } });
    const { client, updates } = fakeClient([row('s1')]);

    expect(await sweepExpiredSlotMedia(client as never, NOW)).toBe(0);
    expect(imageRemove).toHaveBeenCalledTimes(2);
    expect(updates).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      '[scheduler/slot-media-sweep] stored image could not be removed',
      { message: 'bucket busy' },
      { path: `scheduled-media/${USER}/s1.jpg` },
    );
  });

  it('keeps the post for the next tick when a stored upload cannot be removed', async () => {
    uploadStorageRemove.mockResolvedValue({ error: { message: 'bucket busy' } });
    const { client, updates } = fakeClient([uploadRow('s1', THUMBNAIL_ID)]);

    expect(await sweepExpiredSlotMedia(client as never, NOW)).toBe(0);
    expect(updates).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      '[scheduler/slot-media-sweep] stored upload could not be removed',
      { message: 'bucket busy' },
      { upload_id: UPLOAD_ID },
    );
  });

  it('keeps the post when only the thumbnail cannot be removed', async () => {
    uploadStorageRemove.mockImplementation(async (paths: string[]) =>
      paths[0] === THUMBNAIL_PATH ? { error: { message: 'bucket busy' } } : { error: null },
    );
    const { client, updates } = fakeClient([uploadRow('s1', THUMBNAIL_ID)]);

    expect(await sweepExpiredSlotMedia(client as never, NOW)).toBe(0);
    expect(uploadStorageCalls).toEqual([[UPLOAD_PATH], [THUMBNAIL_PATH]]);
    expect(updates).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      '[scheduler/slot-media-sweep] stored upload could not be removed',
      { message: 'bucket busy' },
      { upload_id: THUMBNAIL_ID },
    );
  });

  it('never deletes a path outside the owner scheduled-media folder, but still closes the window', async () => {
    const { client, updates } = fakeClient([row('s1', 'scheduled-media/someone-else/x.jpg')]);

    expect(await sweepExpiredSlotMedia(client as never, NOW)).toBe(1);
    expect(imageRemove).not.toHaveBeenCalled();
    expect(updates).toEqual([CLEARED]);
  });

  it('logs when the window cannot be closed', async () => {
    const { client } = fakeClient([row('s1')], { clearError: { message: 'db down' } });

    expect(await sweepExpiredSlotMedia(client as never, NOW)).toBe(0);
    expect(logger.error).toHaveBeenCalledWith(
      '[scheduler/slot-media-sweep] expired slot media could not be marked removed',
      { message: 'db down' },
      { slotId: 's1' },
    );
  });

  it('throws when the expired posts cannot be listed', async () => {
    const { client } = fakeClient([], { listError: { message: 'db down' } });

    await expect(sweepExpiredSlotMedia(client as never, NOW)).rejects.toThrow(
      'expired slot media could not be listed: db down',
    );
  });
});

describe('expireSlotMedia', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    uploadStorageCalls.length = 0;
    imageRemove.mockReset();
    imageRemove.mockImplementation(async () => ({ error: null }));
    uploadStorageRemove.mockReset();
    uploadStorageRemove.mockImplementation(async () => ({ error: null }));
  });

  it('reads that one post under the same conditions as the sweep, then purges it the same way', async () => {
    const { client, calls, updates } = fakeClient([uploadRow('s1', THUMBNAIL_ID)]);

    expect(await expireSlotMedia(client as never, 's1', NOW)).toBe('removed');

    expect(calls).toEqual(
      expect.arrayContaining([
        ['in', ['status', ['published', 'failed', 'cancelled', 'expired']]],
        ['lte', ['media_expires_at', NOW.toISOString()]],
        ['eq', ['id', 's1']],
      ]),
    );
    expect(uploadStorageCalls).toEqual([[UPLOAD_PATH], [THUMBNAIL_PATH]]);
    expect(updates).toEqual([CLEARED]);
  });

  it('does nothing for a post that is not finished, not expired or gone', async () => {
    const { client, updates } = fakeClient([]);

    expect(await expireSlotMedia(client as never, 's1', NOW)).toBe('not_expired');
    expect(imageRemove).not.toHaveBeenCalled();
    expect(uploadStorageCalls).toEqual([]);
    expect(updates).toEqual([]);
  });

  it('answers failed when the media cannot be removed, so the alarm is retried', async () => {
    imageRemove.mockResolvedValue({ error: { message: 'bucket busy' } });
    const { client, updates } = fakeClient([row('s1')]);

    expect(await expireSlotMedia(client as never, 's1', NOW)).toBe('failed');
    expect(updates).toEqual([]);
  });

  it('throws when the post cannot be read', async () => {
    const { client } = fakeClient([row('s1')], { listError: { message: 'db down' } });

    await expect(expireSlotMedia(client as never, 's1', NOW)).rejects.toThrow(
      'expired slot media could not be read: db down',
    );
  });
});
