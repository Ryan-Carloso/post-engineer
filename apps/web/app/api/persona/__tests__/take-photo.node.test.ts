import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { takeUploadedPhoto } from '../take-photo';
import { logger } from '@/lib/logger';
import type { VideoUploadRow } from '@/lib/videos/signed-upload';
import { fakeUploadStorage, fakeUploadStore } from '@/test/video-upload-fakes';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

function readyRow(): VideoUploadRow {
  return {
    id: 'up-1',
    user_id: 'user-1',
    storage_path: 'user-1/persona-photos/up-1.png',
    declared_content_type: 'image/png',
    detected_content_type: 'image/png',
    size_bytes: 16,
    status: 'ready',
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    created_at: new Date().toISOString(),
    consumed_at: null,
  };
}

describe('takeUploadedPhoto', () => {
  it('stores the photo and deletes the uploaded object', async () => {
    const storage = fakeUploadStorage(PNG);
    const putPhoto = vi.fn(async () => undefined);
    const taken = await takeUploadedPhoto('POST /api/persona', 'user-1', 'persona-1', 'up-1', { store: fakeUploadStore([readyRow()]), storage, putPhoto });
    expect(taken).toEqual({ ok: true, photoPath: 'user-1/persona-1/photo-up-1.png' });
    expect(storage.removed).toEqual([['user-1/persona-photos/up-1.png']]);
  });

  it('answers with the upload error status and names the field', async () => {
    const taken = await takeUploadedPhoto('PATCH /api/persona', 'user-2', 'persona-1', 'up-1', {
      store: fakeUploadStore([readyRow()]),
      storage: fakeUploadStorage(PNG),
      putPhoto: vi.fn(),
    });
    expect(taken.ok).toBe(false);
    if (taken.ok) return;
    expect(taken.response.status).toBe(404);
    expect(await taken.response.json()).toMatchObject({ field: 'photoUploadId' });
  });

  it('answers 500 when the photo cannot be stored', async () => {
    const taken = await takeUploadedPhoto('POST /api/persona', 'user-1', 'persona-1', 'up-1', {
      store: fakeUploadStore([readyRow()]),
      storage: fakeUploadStorage(PNG),
      putPhoto: vi.fn(async () => {
        throw new Error('r2 down');
      }),
    });
    expect(taken.ok).toBe(false);
    if (taken.ok) return;
    expect(taken.response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith('[api/persona] photo upload failed', expect.any(Error), { upload_id: 'up-1' });
  });
});
