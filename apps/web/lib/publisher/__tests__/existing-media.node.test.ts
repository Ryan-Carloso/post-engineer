import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { logger } from '@/lib/logger';
import { imageCleanup, resolveExistingMedia } from '@/lib/publisher/existing-media';
import { StorageNotFoundError } from '@/lib/publisher/store-types';
import { VideoUploadError } from '@/lib/videos/signed-upload';
import { NOW, SLOT_ID, UPLOAD_ID, USER_ID, emptyAccountIds, makeSchedule, makeSlot, makeStore, mediaFile, readyUpload } from './helpers';

const MP4_HEADER = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

const IMAGE_REF = `scheduled-media/${USER_ID}/photo.png`;
const QUICKTIME_BYTES = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('imageCleanup', () => {
  it('accepts only the slot own scheduled-media prefix', () => {
    expect(imageCleanup(makeSlot({ mediaKind: 'image', mediaRef: IMAGE_REF }))).toEqual({ bucket: 'uploads', path: IMAGE_REF });
    expect(imageCleanup(makeSlot({ mediaKind: 'image', mediaRef: 'scheduled-media/other/photo.png' }))).toBeNull();
    expect(imageCleanup(makeSlot({ mediaKind: 'image', mediaRef: `scheduled-media/${USER_ID}/../x.png` }))).toBeNull();
    expect(imageCleanup(makeSlot({ mediaKind: 'image', mediaRef: `scheduled-media/${USER_ID}//x.png` }))).toBeNull();
    expect(imageCleanup(makeSlot({ mediaKind: 'image', mediaRef: null }))).toBeNull();
    expect(imageCleanup(makeSlot({ mediaKind: 'image', mediaRef: IMAGE_REF, userId: null }))).toBeNull();
    expect(imageCleanup(makeSlot({ mediaKind: 'upload', mediaRef: IMAGE_REF }))).toBeNull();
  });
});

describe('resolveExistingMedia', () => {
  const fail = vi.fn(async () => undefined);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('downloads the upload before claiming it, then names the file after the upload id and its type', async () => {
    const order: string[] = [];
    const store = makeStore({
      openVideoUpload: vi.fn(async () => {
        order.push('download');
        return mediaFile();
      }),
      claimVideoUpload: vi.fn(async (_id: string, now: Date) => {
        order.push('claim');
        return readyUpload({ status: 'consumed', consumed_at: now.toISOString() });
      }),
    });
    const resolved = await resolveExistingMedia(store, fail, makeSlot(), NOW);
    expect(order).toEqual(['download', 'claim']);
    expect(resolved?.media).toMatchObject({ name: `${UPLOAD_ID}.mp4`, contentType: 'video/mp4' });
    expect(resolved?.cleanup).toEqual({ bucket: 'videos', path: `${USER_ID}/${UPLOAD_ID}.mp4` });
    expect(store.openVideoUpload).toHaveBeenCalledWith(`${USER_ID}/${UPLOAD_ID}.mp4`, 200 * 1024 * 1024);
    expect(store.updateSlot).toHaveBeenCalledWith(SLOT_ID, { media_claimed_at: NOW.toISOString() });
    expect(fail).not.toHaveBeenCalled();
  });

  it('never downloads the upload for URL-ingest-only slots, resolving by storage reference', async () => {
    const inspectVideoUpload = vi.fn(async () => ({ sizeBytes: 42, header: MP4_HEADER }));
    const store = makeStore({
      inspectVideoUpload,
      claimVideoUpload: vi.fn(async (_id: string, now: Date) => readyUpload({ status: 'consumed', consumed_at: now.toISOString() })),
    });
    const slot = makeSlot({ schedule: makeSchedule({ providers: ['instagram', 'threads', 'facebook'] }) });
    const resolved = await resolveExistingMedia(store, fail, slot, NOW);
    expect(inspectVideoUpload).toHaveBeenCalledWith(`${USER_ID}/${UPLOAD_ID}.mp4`);
    expect(store.openVideoUpload).not.toHaveBeenCalled();
    expect(store.claimVideoUpload).toHaveBeenCalledWith(UPLOAD_ID, NOW);
    expect(resolved?.media.bytes).toBeNull();
    expect(resolved?.media.storageRef).toEqual({ bucket: 'videos', path: `${USER_ID}/${UPLOAD_ID}.mp4` });
    expect(resolved?.cleanup).toEqual({ bucket: 'videos', path: `${USER_ID}/${UPLOAD_ID}.mp4` });
    expect(fail).not.toHaveBeenCalled();
  });

  it('still downloads the upload when a byte provider shares the slot', async () => {
    const inspectVideoUpload = vi.fn(async () => ({ sizeBytes: 42, header: MP4_HEADER }));
    const store = makeStore({ inspectVideoUpload });
    const slot = makeSlot({ schedule: makeSchedule({ providers: ['instagram', 'youtube'] }) });
    const resolved = await resolveExistingMedia(store, fail, slot, NOW);
    expect(store.openVideoUpload).toHaveBeenCalled();
    expect(inspectVideoUpload).not.toHaveBeenCalled();
    expect(resolved?.media.bytes).not.toBeNull();
    expect(resolved?.media.storageRef).toEqual({ bucket: 'videos', path: `${USER_ID}/${UPLOAD_ID}.mp4` });
  });

  it('falls back to the bytes when the stored path is not owner-scoped, never advertising a rejected reference', async () => {
    const inspectVideoUpload = vi.fn(async () => ({ sizeBytes: 42, header: MP4_HEADER }));
    const store = makeStore({
      getVideoUpload: vi.fn(async () => readyUpload({ storage_path: 'legacy/other.mp4' })),
      inspectVideoUpload,
    });
    const slot = makeSlot({ schedule: makeSchedule({ providers: ['instagram', 'threads', 'facebook'] }) });
    const resolved = await resolveExistingMedia(store, fail, slot, NOW);
    expect(inspectVideoUpload).not.toHaveBeenCalled();
    expect(store.openVideoUpload).toHaveBeenCalledWith('legacy/other.mp4', 200 * 1024 * 1024);
    expect(resolved?.media.bytes).not.toBeNull();
    expect(resolved?.media.storageRef).toBeUndefined();
    expect(resolved?.cleanup).toEqual({ bucket: 'videos', path: 'legacy/other.mp4' });
    expect(fail).not.toHaveBeenCalled();
  });

  it('omits the reference on a mixed slot when the stored path is not owner-scoped', async () => {
    const store = makeStore({ getVideoUpload: vi.fn(async () => readyUpload({ storage_path: 'legacy/other.mp4' })) });
    const slot = makeSlot({ schedule: makeSchedule({ providers: ['instagram', 'youtube'] }) });
    const resolved = await resolveExistingMedia(store, fail, slot, NOW);
    expect(store.openVideoUpload).toHaveBeenCalledWith('legacy/other.mp4', 200 * 1024 * 1024);
    expect(resolved?.media.bytes).not.toBeNull();
    expect(resolved?.media.storageRef).toBeUndefined();
  });

  it('fails permanently when the inspected upload is gone or oversized, without claiming', async () => {
    const slot = makeSlot({ schedule: makeSchedule({ providers: ['instagram'] }) });
    const gone = makeStore({ inspectVideoUpload: vi.fn(async () => null) });
    expect(await resolveExistingMedia(gone, fail, slot, NOW)).toBeNull();
    expect(fail).toHaveBeenCalledWith('scheduled upload file is gone');
    expect(gone.claimVideoUpload).not.toHaveBeenCalled();

    const oversized = makeStore({
      inspectVideoUpload: vi.fn(async () => ({ sizeBytes: 201 * 1024 * 1024, header: MP4_HEADER })),
    });
    expect(await resolveExistingMedia(oversized, fail, slot, NOW)).toBeNull();
    expect(fail).toHaveBeenCalledWith('scheduled upload file is invalid: video exceeds the maximum size');
    expect(oversized.claimVideoUpload).not.toHaveBeenCalled();
  });

  it('fails permanently when a URL-ingest-only image is gone, and defers when the probe fails', async () => {
    const slot = makeSlot({
      mediaKind: 'image',
      mediaRef: IMAGE_REF,
      mediaContentType: 'image/png',
      schedule: makeSchedule({ providers: ['facebook'] }),
    });
    const gone = makeStore({ headStorageObject: vi.fn(async () => null) });
    expect(await resolveExistingMedia(gone, fail, slot, NOW)).toBeNull();
    expect(fail).toHaveBeenCalledWith('scheduled image file is gone');
    expect(gone.downloadStorageObject).not.toHaveBeenCalled();

    fail.mockClear();
    const down = makeStore({
      headStorageObject: vi.fn(async () => {
        throw new Error('r2 down');
      }),
    });
    expect(await resolveExistingMedia(down, fail, slot, NOW)).toBeNull();
    expect(fail).not.toHaveBeenCalled();
  });

  it('never downloads a scheduled image for URL-ingest-only slots', async () => {
    const store = makeStore({ headStorageObject: vi.fn(async () => ({ sizeBytes: 123 })) });
    const slot = makeSlot({
      mediaKind: 'image',
      mediaRef: IMAGE_REF,
      mediaContentType: 'image/png',
      schedule: makeSchedule({ providers: ['facebook'] }),
      userId: USER_ID,
    });
    const resolved = await resolveExistingMedia(store, fail, slot, NOW);
    expect(store.downloadStorageObject).not.toHaveBeenCalled();
    expect(resolved?.media.bytes).toBeNull();
    expect(resolved?.media.storageRef).toEqual({ bucket: 'uploads', path: IMAGE_REF });
    expect(fail).not.toHaveBeenCalled();
  });

  it('falls back to downloading the image when the store cannot head objects', async () => {
    const store = makeStore();
    const slot = makeSlot({
      mediaKind: 'image',
      mediaRef: IMAGE_REF,
      mediaContentType: 'image/png',
      schedule: makeSchedule({ providers: ['facebook'] }),
      userId: USER_ID,
    });
    const resolved = await resolveExistingMedia(store, fail, slot, NOW);
    expect(store.downloadStorageObject).toHaveBeenCalledWith('uploads', IMAGE_REF);
    expect(resolved?.media.bytes).not.toBeNull();
    expect(resolved?.media.storageRef).toEqual({ bucket: 'uploads', path: IMAGE_REF });
  });

  it.each([
    ['video/quicktime', 'mov', QUICKTIME_BYTES],
    ['image/jpeg', 'jpg', JPEG_BYTES],
    ['image/png', 'png', PNG_BYTES],
  ])('maps the %s upload to the .%s extension', async (type, extension, bytes) => {
    const store = makeStore({
      getVideoUpload: vi.fn(async () => readyUpload({ declared_content_type: type })),
      openVideoUpload: vi.fn(async () => mediaFile(bytes)),
    });
    const resolved = await resolveExistingMedia(store, fail, makeSlot(), NOW);
    expect(resolved?.media.name).toBe(`${UPLOAD_ID}.${extension}`);
  });

  it('falls back to the detected type and then to video/mp4', async () => {
    const detected = makeStore({
      getVideoUpload: vi.fn(async () => readyUpload({ declared_content_type: null, detected_content_type: 'video/quicktime' })),
      openVideoUpload: vi.fn(async () => mediaFile(QUICKTIME_BYTES)),
    });
    expect((await resolveExistingMedia(detected, fail, makeSlot(), NOW))?.media.contentType).toBe('video/quicktime');
    const none = makeStore({
      getVideoUpload: vi.fn(async () => readyUpload({ declared_content_type: null, detected_content_type: null })),
    });
    expect((await resolveExistingMedia(none, fail, makeSlot(), NOW))?.media.contentType).toBe('video/mp4');
  });

  it('fails permanently without a download when the upload id is missing', async () => {
    const store = makeStore();
    expect(await resolveExistingMedia(store, fail, makeSlot({ mediaRef: null }), NOW)).toBeNull();
    expect(fail).toHaveBeenCalledWith('scheduled video upload id is missing');
    expect(store.getVideoUpload).not.toHaveBeenCalled();
  });

  it('fails permanently without querying when media_ref is a legacy storage path', async () => {
    const store = makeStore();
    expect(await resolveExistingMedia(store, fail, makeSlot({ mediaRef: 'review-demo/1.mp4' }), NOW)).toBeNull();
    expect(fail).toHaveBeenCalledWith('scheduled video upload id is not valid (media: review-demo/1.mp4)');
    expect(store.getVideoUpload).not.toHaveBeenCalled();
  });

  it('resolves every carousel upload in order and claims each one', async () => {
    const secondId = '00000000-0000-4000-8000-0000000000a2';
    const store = makeStore({
      getVideoUpload: vi.fn(async (id: string) =>
        readyUpload({
          id,
          storage_path: `${USER_ID}/${id}.jpg`,
          declared_content_type: 'image/jpeg',
          detected_content_type: 'image/jpeg',
        }),
      ),
      openVideoUpload: vi.fn(async () => mediaFile(JPEG_BYTES)),
    });
    const slot = makeSlot({ mediaRefs: [UPLOAD_ID, secondId], mediaContentType: 'image/jpeg' });
    const resolved = await resolveExistingMedia(store, fail, slot, NOW);
    expect(resolved?.items.map((item) => item.name)).toEqual([`${UPLOAD_ID}.jpg`, `${secondId}.jpg`]);
    expect(resolved?.cleanups).toEqual([
      { bucket: 'videos', path: `${USER_ID}/${UPLOAD_ID}.jpg` },
      { bucket: 'videos', path: `${USER_ID}/${secondId}.jpg` },
    ]);
    expect(resolved?.media.name).toBe(`${UPLOAD_ID}.jpg`);
    expect(store.claimVideoUpload).toHaveBeenCalledWith(UPLOAD_ID, NOW);
    expect(store.claimVideoUpload).toHaveBeenCalledWith(secondId, NOW);
  });

  it('fails the whole carousel when a later upload is gone', async () => {
    const secondId = '00000000-0000-4000-8000-0000000000a2';
    const store = makeStore({
      getVideoUpload: vi.fn(async (id: string) => (id === secondId ? null : readyUpload())),
    });
    const slot = makeSlot({ mediaRefs: [UPLOAD_ID, secondId] });
    expect(await resolveExistingMedia(store, fail, slot, NOW)).toBeNull();
    expect(fail).toHaveBeenCalledWith(`scheduled video upload not found (upload: ${secondId})`);
  });

  it('claims the remaining carousel uploads with the existing slot stamp on resume', async () => {
    const secondId = '00000000-0000-4000-8000-0000000000a2';
    const stamp = '2026-12-01T11:00:00.000Z';
    const store = makeStore({
      getVideoUpload: vi.fn(async (id: string) =>
        id === UPLOAD_ID
          ? readyUpload({ id, status: 'consumed', consumed_at: stamp, storage_path: `${USER_ID}/${id}.jpg`, declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' })
          : readyUpload({ id, storage_path: `${USER_ID}/${id}.jpg`, declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' }),
      ),
      openVideoUpload: vi.fn(async () => mediaFile(JPEG_BYTES)),
    });
    const slot = makeSlot({ mediaRefs: [UPLOAD_ID, secondId], mediaContentType: 'image/jpeg', mediaClaimedAt: stamp });
    const resolved = await resolveExistingMedia(store, fail, slot, NOW);
    expect(resolved?.items).toHaveLength(2);
    expect(store.claimVideoUpload).toHaveBeenCalledTimes(1);
    expect(store.claimVideoUpload).toHaveBeenCalledWith(secondId, new Date(stamp));
    expect(store.updateSlot).toHaveBeenCalledWith(SLOT_ID, { media_claimed_at: stamp });
  });

  it('releases the earlier carousel files when a later claim throws', async () => {
    const secondId = '00000000-0000-4000-8000-0000000000a2';
    const opened: Array<ReturnType<typeof mediaFile>> = [];
    const store = makeStore({
      getVideoUpload: vi.fn(async (id: string) => readyUpload({ id, storage_path: `${USER_ID}/${id}.mp4` })),
      openVideoUpload: vi.fn(async () => {
        const file = mediaFile();
        opened.push(file);
        return file;
      }),
      claimVideoUpload: vi.fn(async (id: string, now: Date) => {
        if (id === secondId) throw new Error('claim exploded');
        return readyUpload({ id, status: 'consumed', consumed_at: now.toISOString() });
      }),
    });
    const slot = makeSlot({ mediaRefs: [UPLOAD_ID, secondId] });
    await expect(resolveExistingMedia(store, fail, slot, NOW)).rejects.toThrow('claim exploded');
    expect(opened).toHaveLength(2);
    expect(opened[0].release).toHaveBeenCalledTimes(1);
  });

  it('releases every earlier carousel file even when one release throws', async () => {
    const secondId = '00000000-0000-4000-8000-0000000000a2';
    const thirdId = '00000000-0000-4000-8000-0000000000a3';
    const opened: Array<ReturnType<typeof mediaFile>> = [];
    const store = makeStore({
      getVideoUpload: vi.fn(async (id: string) => readyUpload({ id, storage_path: `${USER_ID}/${id}.mp4` })),
      openVideoUpload: vi.fn(async () => {
        const file = mediaFile();
        if (opened.length === 0) {
          file.release = vi.fn(async () => {
            throw new Error('release exploded');
          });
        }
        opened.push(file);
        return file;
      }),
      claimVideoUpload: vi.fn(async (id: string, now: Date) => {
        if (id === thirdId) throw new Error('claim exploded');
        return readyUpload({ id, status: 'consumed', consumed_at: now.toISOString() });
      }),
    });
    const slot = makeSlot({ mediaRefs: [UPLOAD_ID, secondId, thirdId] });
    await expect(resolveExistingMedia(store, fail, slot, NOW)).rejects.toThrow('claim exploded');
    expect(opened).toHaveLength(3);
    expect(opened[0].release).toHaveBeenCalledTimes(1);
    expect(opened[1].release).toHaveBeenCalledTimes(1);
  });

  it('uses the row the plan already loaded instead of reading it again', async () => {
    const store = makeStore();
    const loaded = readyUpload({ storage_path: `${USER_ID}/loaded.mp4` });
    const resolved = await resolveExistingMedia(store, fail, makeSlot(), NOW, loaded);
    expect(resolved?.cleanup).toEqual({ bucket: 'videos', path: `${USER_ID}/loaded.mp4` });
    expect(store.getVideoUpload).not.toHaveBeenCalled();
    expect(store.claimVideoUpload).toHaveBeenCalledWith(UPLOAD_ID, NOW);
  });

  it('treats a loaded null as a missing row, and an absent row as one still to read', async () => {
    const store = makeStore();
    expect(await resolveExistingMedia(store, fail, makeSlot(), NOW, null)).toBeNull();
    expect(fail).toHaveBeenCalledWith(`scheduled video upload not found (upload: ${UPLOAD_ID})`);
    expect(store.getVideoUpload).not.toHaveBeenCalled();

    expect(await resolveExistingMedia(store, fail, makeSlot(), NOW, undefined)).not.toBeNull();
    expect(store.getVideoUpload).toHaveBeenCalledTimes(1);
  });

  it('reads the row fresh to recover from a claim error even when the plan loaded it', async () => {
    const store = makeStore({
      getVideoUpload: vi.fn(async () => readyUpload({ status: 'consumed', consumed_at: NOW.toISOString() })),
      claimVideoUpload: vi.fn(async () => {
        throw new Error('db down');
      }),
    });
    await expect(resolveExistingMedia(store, fail, makeSlot(), NOW, readyUpload())).rejects.toThrow('db down');
    expect(store.getVideoUpload).toHaveBeenCalledTimes(1);
    expect(store.removeStorageObject).toHaveBeenCalledWith('videos', `${USER_ID}/${UPLOAD_ID}.mp4`);
  });

  it('fails permanently for a missing row and for a row of another user', async () => {
    expect(await resolveExistingMedia(makeStore({ getVideoUpload: vi.fn(async () => null) }), fail, makeSlot(), NOW)).toBeNull();
    expect(fail).toHaveBeenLastCalledWith(`scheduled video upload not found (upload: ${UPLOAD_ID})`);
    expect(
      await resolveExistingMedia(makeStore({ getVideoUpload: vi.fn(async () => readyUpload({ user_id: 'other' })) }), fail, makeSlot(), NOW),
    ).toBeNull();
    expect(fail).toHaveBeenLastCalledWith(`scheduled video upload belongs to another user (upload: ${UPLOAD_ID})`);
  });

  it('fails permanently for a consumed row without the slot own claim and for a foreign claim', async () => {
    const consumed = readyUpload({ status: 'consumed', consumed_at: '2026-11-27T11:00:00.000Z' });
    const store = makeStore({ getVideoUpload: vi.fn(async () => consumed) });
    expect(await resolveExistingMedia(store, fail, makeSlot(), NOW)).toBeNull();
    expect(fail).toHaveBeenLastCalledWith('scheduled video upload is no longer ready (upload status: consumed)');
    expect(await resolveExistingMedia(store, fail, makeSlot({ mediaClaimedAt: '2026-11-27T10:00:00.000Z' }), NOW)).toBeNull();
    expect(fail).toHaveBeenLastCalledWith('scheduled video upload is no longer ready (upload status: consumed)');
    expect(await resolveExistingMedia(store, fail, makeSlot({ mediaClaimedAt: null }), NOW)).toBeNull();
    expect(store.openVideoUpload).not.toHaveBeenCalled();
  });

  it('trusts a consumed row on a resume when the claim is the slot own, without claiming again', async () => {
    const consumed = readyUpload({ status: 'consumed', consumed_at: '2026-11-27T11:00:00.000Z' });
    const store = makeStore({ getVideoUpload: vi.fn(async () => consumed) });
    const resolved = await resolveExistingMedia(store, fail, makeSlot({ mediaClaimedAt: '2026-11-27T11:00:00+00:00' }), NOW);
    expect(resolved?.media.name).toBe(`${UPLOAD_ID}.mp4`);
    expect(store.claimVideoUpload).not.toHaveBeenCalled();
    expect(store.updateSlot).not.toHaveBeenCalled();
  });

  it('trusts a consumed row the slot itself claimed even when the slot went back to ready before the next claim', async () => {
    const consumed = readyUpload({ status: 'consumed', consumed_at: '2026-12-20T23:35:30.000Z' });
    const store = makeStore({ getVideoUpload: vi.fn(async () => consumed) });
    const resolved = await resolveExistingMedia(store, fail, makeSlot({ mediaClaimedAt: '2026-12-20T23:35:30.000Z' }), NOW);
    expect(resolved?.media.name).toBe(`${UPLOAD_ID}.mp4`);
    expect(fail).not.toHaveBeenCalled();
    expect(store.claimVideoUpload).not.toHaveBeenCalled();
  });

  it('fails permanently when the row has no stored file', async () => {
    const store = makeStore({ getVideoUpload: vi.fn(async () => readyUpload({ storage_path: null })) });
    expect(await resolveExistingMedia(store, fail, makeSlot(), NOW)).toBeNull();
    expect(fail).toHaveBeenCalledWith('scheduled video upload has no stored file');
    expect(store.openVideoUpload).not.toHaveBeenCalled();
  });

  it('fails permanently when the object is gone and defers on any other download error, never claiming', async () => {
    const gone = makeStore({
      openVideoUpload: vi.fn(async () => {
        throw new StorageNotFoundError('videos');
      }),
    });
    expect(await resolveExistingMedia(gone, fail, makeSlot(), NOW)).toBeNull();
    expect(fail).toHaveBeenLastCalledWith('scheduled upload file is gone');
    expect(gone.claimVideoUpload).not.toHaveBeenCalled();

    fail.mockClear();
    const flaky = makeStore({
      openVideoUpload: vi.fn(async () => {
        throw new Error('storage 503 token=abc');
      }),
    });
    expect(await resolveExistingMedia(flaky, fail, makeSlot(), NOW)).toBeNull();
    expect(fail).not.toHaveBeenCalled();
    expect(flaky.claimVideoUpload).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('[publisher] scheduled upload download failed, retrying later', {
      slotId: SLOT_ID,
      reason: 'storage 503 token=[redacted]',
    });
  });

  it('fails permanently when the stored file is not what was declared or is too large, never claiming', async () => {
    const junk = mediaFile(new TextEncoder().encode('not a video at all......'));
    const swapped = makeStore({ openVideoUpload: vi.fn(async () => junk) });
    expect(await resolveExistingMedia(swapped, fail, makeSlot(), NOW)).toBeNull();
    expect(fail).toHaveBeenLastCalledWith(
      'scheduled upload file is invalid: The uploaded file is not an MP4 or MOV video, or a JPEG or PNG image.',
    );
    expect(swapped.claimVideoUpload).not.toHaveBeenCalled();
    expect(junk.release).toHaveBeenCalledTimes(1);

    const huge = makeStore({
      openVideoUpload: vi.fn(async () => {
        throw new VideoUploadError('Video is too large. Maximum is 200 MB.', 413, 'VIDEO_UPLOAD_TOO_LARGE');
      }),
    });
    expect(await resolveExistingMedia(huge, fail, makeSlot(), NOW)).toBeNull();
    expect(fail).toHaveBeenLastCalledWith('scheduled upload file is invalid: Video is too large. Maximum is 200 MB.');
  });

  it('releases the downloaded file when the claim is lost and keeps it for the publish otherwise', async () => {
    const lost = mediaFile();
    await resolveExistingMedia(makeStore({ openVideoUpload: vi.fn(async () => lost), claimVideoUpload: vi.fn(async () => null) }), fail, makeSlot(), NOW);
    expect(lost.release).toHaveBeenCalledTimes(1);

    const kept = mediaFile();
    const resolved = await resolveExistingMedia(makeStore({ openVideoUpload: vi.fn(async () => kept) }), fail, makeSlot(), NOW);
    expect(kept.release).not.toHaveBeenCalled();
    await resolved?.release?.();
    expect(kept.release).toHaveBeenCalledTimes(1);
  });

  it('fails permanently when the claim is lost', async () => {
    const store = makeStore({ claimVideoUpload: vi.fn(async () => null) });
    expect(await resolveExistingMedia(store, fail, makeSlot(), NOW)).toBeNull();
    expect(fail).toHaveBeenCalledWith('scheduled video upload was already used');
  });

  it('removes the claimed bytes and rethrows when stamping the claim fails', async () => {
    const getVideoUpload = vi
      .fn()
      .mockResolvedValueOnce(readyUpload())
      .mockResolvedValue(readyUpload({ status: 'consumed', consumed_at: NOW.toISOString() }));
    const store = makeStore({
      getVideoUpload,
      updateSlot: vi.fn(async (_slotId: string, fields: Record<string, unknown>) => {
        if ('media_claimed_at' in fields) throw new Error('db down');
      }),
    });
    await expect(resolveExistingMedia(store, fail, makeSlot(), NOW)).rejects.toThrow('db down');
    expect(store.getSlotMediaClaimedAt).toHaveBeenCalledWith(SLOT_ID);
    expect(store.removeStorageObject).toHaveBeenCalledWith('videos', `${USER_ID}/${UPLOAD_ID}.mp4`);
    expect(fail).not.toHaveBeenCalled();
  });

  it('keeps the bytes and rethrows when stamping the claim fails after the stamp committed', async () => {
    const getVideoUpload = vi
      .fn()
      .mockResolvedValueOnce(readyUpload())
      .mockResolvedValue(readyUpload({ status: 'consumed', consumed_at: NOW.toISOString() }));
    const store = makeStore({
      getVideoUpload,
      getSlotMediaClaimedAt: vi.fn(async () => NOW.toISOString()),
      updateSlot: vi.fn(async (_slotId: string, fields: Record<string, unknown>) => {
        if ('media_claimed_at' in fields) throw new Error('db down');
      }),
    });
    await expect(resolveExistingMedia(store, fail, makeSlot(), NOW)).rejects.toThrow('db down');
    expect(store.removeStorageObject).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
  });

  it('keeps the bytes and reports the original error when the stamp lookup fails too', async () => {
    const store = makeStore({
      getSlotMediaClaimedAt: vi.fn(async () => {
        throw new Error('lookup down');
      }),
      updateSlot: vi.fn(async (_slotId: string, fields: Record<string, unknown>) => {
        if ('media_claimed_at' in fields) throw new Error('db down');
      }),
    });
    await expect(resolveExistingMedia(store, fail, makeSlot(), NOW)).rejects.toThrow('db down');
    expect(store.removeStorageObject).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('[publisher] claim-stamp lookup failed after a stamp error, leaving the bytes in place', {
      slotId: SLOT_ID,
      reason: 'lookup down',
    });
  });

  it('removes the claimed bytes and rethrows when the claim itself fails after committing', async () => {
    const getVideoUpload = vi
      .fn()
      .mockResolvedValueOnce(readyUpload())
      .mockResolvedValue(readyUpload({ status: 'consumed', consumed_at: NOW.toISOString() }));
    const store = makeStore({
      getVideoUpload,
      claimVideoUpload: vi.fn(async () => {
        throw new Error('db down');
      }),
    });
    await expect(resolveExistingMedia(store, fail, makeSlot(), NOW)).rejects.toThrow('db down');
    expect(store.removeStorageObject).toHaveBeenCalledWith('videos', `${USER_ID}/${UPLOAD_ID}.mp4`);
    expect(fail).not.toHaveBeenCalled();
  });

  it('leaves the bytes alone when the claim fails before committing', async () => {
    const store = makeStore({
      claimVideoUpload: vi.fn(async () => {
        throw new Error('db down');
      }),
    });
    await expect(resolveExistingMedia(store, fail, makeSlot(), NOW)).rejects.toThrow('db down');
    expect(store.removeStorageObject).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
  });

  it('leaves the bytes alone when the re-read shows a claim from another consumer', async () => {
    const getVideoUpload = vi
      .fn()
      .mockResolvedValueOnce(readyUpload())
      .mockResolvedValue(readyUpload({ status: 'consumed', consumed_at: '2026-11-27T11:00:00.000Z' }));
    const store = makeStore({
      getVideoUpload,
      claimVideoUpload: vi.fn(async () => {
        throw new Error('db down');
      }),
    });
    await expect(resolveExistingMedia(store, fail, makeSlot(), NOW)).rejects.toThrow('db down');
    expect(store.removeStorageObject).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
  });

  it('leaves the bytes alone and reports the original error when the re-read after a claim failure fails too', async () => {
    const getVideoUpload = vi.fn().mockResolvedValueOnce(readyUpload()).mockRejectedValue(new Error('lookup down'));
    const store = makeStore({
      getVideoUpload,
      claimVideoUpload: vi.fn(async () => {
        throw new Error('db down');
      }),
    });
    await expect(resolveExistingMedia(store, fail, makeSlot(), NOW)).rejects.toThrow('db down');
    expect(store.removeStorageObject).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('[publisher] claimed-upload lookup failed after a claim error, leaving the bytes in place', {
      slotId: SLOT_ID,
      reason: 'lookup down',
    });
  });

  it('still reports the original error when removing the claimed bytes fails too', async () => {
    const getVideoUpload = vi
      .fn()
      .mockResolvedValueOnce(readyUpload())
      .mockResolvedValue(readyUpload({ status: 'consumed', consumed_at: NOW.toISOString() }));
    const store = makeStore({
      getVideoUpload,
      updateSlot: vi.fn(async (_slotId: string, fields: Record<string, unknown>) => {
        if ('media_claimed_at' in fields) throw new Error('db down');
      }),
      removeStorageObject: vi.fn(async () => {
        throw new Error('bucket down');
      }),
    });
    await expect(resolveExistingMedia(store, fail, makeSlot(), NOW)).rejects.toThrow('db down');
    expect(logger.warn).toHaveBeenCalledWith('[publisher] claimed-upload cleanup failed after a claim error', {
      slotId: SLOT_ID,
      reason: 'bucket down',
    });
  });

  it('does not record a claim time when the claim returned none', async () => {
    const store = makeStore({ claimVideoUpload: vi.fn(async () => readyUpload({ status: 'consumed', consumed_at: null })) });
    await resolveExistingMedia(store, fail, makeSlot(), NOW);
    expect(store.updateSlot).not.toHaveBeenCalled();
  });

  it('resolves an image from the uploads bucket with its content type', async () => {
    const store = makeStore();
    const slot = makeSlot({ mediaKind: 'image', mediaRef: IMAGE_REF, mediaContentType: 'image/png' });
    const resolved = await resolveExistingMedia(store, fail, slot, NOW);
    expect(store.downloadStorageObject).toHaveBeenCalledWith('uploads', IMAGE_REF);
    expect(resolved).toMatchObject({ media: { name: 'image.png', contentType: 'image/png' }, cleanup: null });
  });

  it('defaults an image to jpeg', async () => {
    const slot = makeSlot({ mediaKind: 'image', mediaRef: IMAGE_REF, mediaContentType: null });
    const resolved = await resolveExistingMedia(makeStore(), fail, slot, NOW);
    expect(resolved?.media).toMatchObject({ name: 'image.jpg', contentType: 'image/jpeg' });
  });

  it('fails an image outside the slot prefix without downloading', async () => {
    const store = makeStore();
    const slot = makeSlot({ mediaKind: 'image', mediaRef: 'scheduled-media/other/x.png' });
    expect(await resolveExistingMedia(store, fail, slot, NOW)).toBeNull();
    expect(fail).toHaveBeenCalledWith('scheduled image path is invalid');
    expect(store.downloadStorageObject).not.toHaveBeenCalled();
  });

  it('fails an image whose object is gone permanently and defers on a transient download error', async () => {
    const slot = makeSlot({ mediaKind: 'image', mediaRef: IMAGE_REF });
    const gone = makeStore({
      downloadStorageObject: vi.fn(async () => {
        throw new StorageNotFoundError('uploads');
      }),
    });
    expect(await resolveExistingMedia(gone, fail, slot, NOW)).toBeNull();
    expect(fail).toHaveBeenLastCalledWith('scheduled image file is gone');
    fail.mockClear();
    const flaky = makeStore({
      downloadStorageObject: vi.fn(async () => {
        throw new Error('timeout');
      }),
    });
    expect(await resolveExistingMedia(flaky, fail, slot, NOW)).toBeNull();
    expect(fail).not.toHaveBeenCalled();
  });

  it('returns nothing for a slot without a media kind', async () => {
    expect(await resolveExistingMedia(makeStore(), fail, makeSlot({ mediaKind: null }), NOW)).toBeNull();
  });
});


describe('resolveExistingMedia text', () => {
  const fail = vi.fn(async () => undefined);

  it('resolves a synthetic text media without touching storage or the upload store', async () => {
    const store = makeStore();
    const slot = makeSlot({
      mediaKind: 'text',
      mediaRef: null,
      schedule: makeSchedule({ providers: ['blogger'], accountIds: { ...emptyAccountIds(), blogger: ['blog-1'] } }),
    });
    const resolved = await resolveExistingMedia(store, fail, slot, NOW);
    expect(resolved).toEqual({
      media: { name: 'post.txt', bytes: null, contentType: 'text/plain' },
      items: [{ name: 'post.txt', bytes: null, contentType: 'text/plain' }],
      cleanup: null,
    });
    expect(store.openVideoUpload).not.toHaveBeenCalled();
    expect(store.downloadStorageObject).not.toHaveBeenCalled();
    expect(store.claimVideoUpload).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
  });
});
