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
const EXPIRED = {
  id: 'old',
  storage_path: 'user-1/direct-uploads/old.mp4',
  status: 'ready' as const,
  expires_at: '2026-12-25T09:00:00.000Z',
};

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

  it.each([
    ['an expired upload', 'pending', '2026-12-25T09:00:00.000Z', true],
    ['an upload already used by a post', 'consumed', '2026-12-25T09:00:00.000Z', false],
    ['an upload whose expiry moved forward', 'ready', '2026-12-25T11:00:00.000Z', false],
  ] as const)('sweeps %s as its current row allows', async (_name, status, expiresAt, removed) => {
    const store = fakeUploadStore();
    const storage = fakeUploadStorage(null);
    const first = await mintVideoUpload(store, storage, 'user-1', { contentType: 'image/png', sizeBytes: 4 }, NOW);
    const row = store.rows.get(first.uploadId)!;
    store.rows.set(row.id, { ...row, status, expires_at: expiresAt });
    vi.spyOn(store, 'listExpired').mockResolvedValue([row]);

    await scheduled[0]();

    expect(storage.removed).toEqual(removed ? [[row.storage_path]] : []);
    expect(store.rows.has(row.id)).toBe(!removed);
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
