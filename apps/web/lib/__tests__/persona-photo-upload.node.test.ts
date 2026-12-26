import { describe, expect, it, vi } from 'vitest';

import { takePersonaPhotoUpload } from '@/lib/persona-photo-upload';
import {
  MAX_PERSONA_PHOTO_BYTES,
  PERSONA_PHOTO_UPLOAD_TTL_MS,
  completeVideoUpload,
  mintVideoUpload,
  type VideoUploadRow,
} from '@/lib/videos/signed-upload';
import { fakeUploadStorage, fakeUploadStore } from '@/test/video-upload-fakes';

const NOW = new Date('2026-12-11T10:00:00.000Z');
const USER = 'user-1';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const GIF = Buffer.from('GIF89a----------', 'ascii');

function photoRow(overrides: Partial<VideoUploadRow> = {}): VideoUploadRow {
  return {
    id: 'up-1',
    user_id: USER,
    storage_path: `${USER}/persona-photos/up-1.png`,
    declared_content_type: 'image/png',
    detected_content_type: null,
    size_bytes: 16,
    status: 'pending',
    expires_at: new Date(NOW.getTime() + PERSONA_PHOTO_UPLOAD_TTL_MS).toISOString(),
    created_at: NOW.toISOString(),
    consumed_at: null,
    ...overrides,
  };
}

function deps(rows: VideoUploadRow[], bytes: Buffer | null = PNG, sizeBytes?: number) {
  const store = fakeUploadStore(rows);
  const storage = fakeUploadStorage(bytes, sizeBytes);
  const putPhoto = vi.fn(async () => undefined);
  return { store, storage, putPhoto };
}

describe('minting a persona photo upload', () => {
  it('picks the key under the caller prefix, signs the content type and expires in five minutes', async () => {
    const { store, storage } = deps([]);
    const minted = await mintVideoUpload(store, storage, USER, { contentType: 'image/webp', sizeBytes: 100 }, NOW, 'persona_photo');
    expect(minted.storagePath).toBe(`${USER}/persona-photos/${minted.uploadId}.webp`);
    expect(storage.signed).toEqual([{ path: minted.storagePath, contentType: 'image/webp', ttlMs: 5 * 60 * 1000 }]);
    expect(minted.expiresAt).toBe('2026-12-11T10:05:00.000Z');
    expect(minted.maxBytes).toBe(MAX_PERSONA_PHOTO_BYTES);
  });
});

describe('completing a persona photo upload', () => {
  it('accepts a PNG within the limit', async () => {
    const { store, storage } = deps([photoRow()]);
    await expect(completeVideoUpload(store, storage, USER, 'up-1', NOW)).resolves.toMatchObject({ status: 'ready', contentType: 'image/png' });
  });

  it('refuses a file over 10 MB and deletes the object', async () => {
    const { store, storage } = deps([photoRow()], PNG, MAX_PERSONA_PHOTO_BYTES + 1);
    await expect(completeVideoUpload(store, storage, USER, 'up-1', NOW)).rejects.toMatchObject({ status: 413 });
    expect(storage.removed).toEqual([[`${USER}/persona-photos/up-1.png`]]);
  });

  it('refuses a file whose first bytes are not an allowed image and deletes the object', async () => {
    const { store, storage } = deps([photoRow()], GIF);
    await expect(completeVideoUpload(store, storage, USER, 'up-1', NOW)).rejects.toMatchObject({ status: 400 });
    expect(storage.removed).toEqual([[`${USER}/persona-photos/up-1.png`]]);
  });

  it('refuses another user', async () => {
    const { store, storage } = deps([photoRow()]);
    await expect(completeVideoUpload(store, storage, 'user-2', 'up-1', NOW)).rejects.toMatchObject({ status: 404 });
  });
});

describe('takePersonaPhotoUpload', () => {
  it('copies a completed photo to the persona and consumes the upload', async () => {
    const d = deps([photoRow({ status: 'ready', detected_content_type: 'image/png' })]);
    const taken = await takePersonaPhotoUpload(d, USER, 'persona-1', 'up-1', NOW);
    expect(taken).toEqual({ photoPath: `${USER}/persona-1/photo-up-1.png`, sourcePath: `${USER}/persona-photos/up-1.png` });
    expect(d.putPhoto).toHaveBeenCalledWith(`${USER}/persona-1/photo-up-1.png`, new Uint8Array(PNG), 'image/png');
    expect(d.store.rows.get('up-1')?.status).toBe('consumed');
  });

  it('never writes a new photo over the previous one, so a cached copy of the old photo cannot answer for it', async () => {
    const d = deps([
      photoRow({ status: 'ready' }),
      photoRow({ id: 'up-2', status: 'ready', storage_path: `${USER}/persona-photos/up-2.png` }),
    ]);
    const first = await takePersonaPhotoUpload(d, USER, 'persona-1', 'up-1', NOW);
    const second = await takePersonaPhotoUpload(d, USER, 'persona-1', 'up-2', NOW);
    expect(second.photoPath).not.toBe(first.photoPath);
  });

  it('refuses an upload owned by another user', async () => {
    const d = deps([photoRow({ status: 'ready', user_id: 'user-2' })]);
    await expect(takePersonaPhotoUpload(d, USER, 'persona-1', 'up-1', NOW)).rejects.toMatchObject({ status: 404 });
    expect(d.putPhoto).not.toHaveBeenCalled();
  });

  it('refuses a video upload as a persona photo', async () => {
    const d = deps([photoRow({ status: 'ready', storage_path: `${USER}/direct-uploads/up-1.mp4` })]);
    await expect(takePersonaPhotoUpload(d, USER, 'persona-1', 'up-1', NOW)).rejects.toMatchObject({ status: 404 });
  });

  it('refuses an upload that was not completed', async () => {
    const d = deps([photoRow()]);
    await expect(takePersonaPhotoUpload(d, USER, 'persona-1', 'up-1', NOW)).rejects.toMatchObject({ status: 409 });
  });

  it('refuses an upload used before', async () => {
    const d = deps([photoRow({ status: 'consumed' })]);
    await expect(takePersonaPhotoUpload(d, USER, 'persona-1', 'up-1', NOW)).rejects.toMatchObject({ status: 409 });
  });

  it('refuses an expired upload and deletes its object', async () => {
    const d = deps([photoRow({ status: 'ready', expires_at: NOW.toISOString() })]);
    await expect(takePersonaPhotoUpload(d, USER, 'persona-1', 'up-1', NOW)).rejects.toMatchObject({ status: 410 });
    expect(d.storage.removed).toEqual([[`${USER}/persona-photos/up-1.png`]]);
  });

  it('checks the stored bytes again before using them', async () => {
    const d = deps([photoRow({ status: 'ready' })], GIF);
    await expect(takePersonaPhotoUpload(d, USER, 'persona-1', 'up-1', NOW)).rejects.toMatchObject({ status: 400 });
    expect(d.putPhoto).not.toHaveBeenCalled();
  });
});
