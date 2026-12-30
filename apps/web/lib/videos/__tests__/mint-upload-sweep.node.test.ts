import { beforeEach, describe, expect, it, vi } from 'vitest';

const scheduled: Array<() => Promise<void>> = [];

vi.mock('next/server', () => ({
  after: (task: () => Promise<void>) => {
    scheduled.push(task);
  },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));

import { logger } from '@/lib/logger';
import { mintVideoUpload } from '@/lib/videos/signed-upload';
import { fakeUploadStorage, fakeUploadStore } from '@/test/video-upload-fakes';

const NOW = new Date('2026-12-25T10:00:00.000Z');
const EXPIRED = { id: 'old', storage_path: 'user-1/direct-uploads/old.mp4' };

beforeEach(() => {
  scheduled.length = 0;
  vi.clearAllMocks();
});

describe('the expired upload sweep of mintVideoUpload', () => {
  it.each(['media', 'persona_photo'] as const)('returns the %s upload URL before the sweep runs', async (kind) => {
    const store = fakeUploadStore();
    const storage = fakeUploadStorage(null);
    const listExpired = vi.spyOn(store, 'listExpired').mockResolvedValue([EXPIRED]);
    const claim = vi.spyOn(store, 'claimExpiredUpload').mockResolvedValue(true);
    const deleteUpload = vi.spyOn(store, 'deleteUpload');

    const minted = await mintVideoUpload(store, storage, 'user-1', { contentType: 'image/png', sizeBytes: 4 }, NOW, kind);

    expect(minted.signedUrl).toContain(minted.uploadId);
    expect(listExpired).not.toHaveBeenCalled();
    expect(storage.removed).toEqual([]);
    expect(scheduled).toHaveLength(1);

    await scheduled[0]();

    expect(claim.mock.calls.map(([id]) => id)).toEqual([EXPIRED.id]);
    expect(storage.removed).toEqual([[EXPIRED.storage_path]]);
    expect(deleteUpload.mock.calls).toEqual([[EXPIRED.id]]);
    expect([...store.rows.keys()]).toEqual([minted.uploadId]);
  });

  it('keeps the minted upload and logs the error when the sweep fails', async () => {
    const store = fakeUploadStore();
    const failure = new Error('db down');
    vi.spyOn(store, 'listExpired').mockRejectedValue(failure);

    const minted = await mintVideoUpload(store, fakeUploadStorage(null), 'user-1', { contentType: 'video/mp4', sizeBytes: 4 }, NOW);
    expect(scheduled).toHaveLength(1);
    await expect(scheduled[0]()).resolves.toBeUndefined();

    expect(store.rows.has(minted.uploadId)).toBe(true);
    expect(logger.error).toHaveBeenCalledWith('[after-response] expired video upload sweep failed', failure);
  });
});
