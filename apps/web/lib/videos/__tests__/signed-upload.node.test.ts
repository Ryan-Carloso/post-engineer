import { describe, expect, it, vi, type Mock } from 'vitest';

import { CLAIMED_UPLOAD_EXPIRY } from '../signed-upload-store';
import {
  MAX_VIDEO_UPLOAD_BYTES,
  VideoUploadError,
  assertUploadFitsProviders,
  claimUploadForPublish,
  completeVideoUpload,
  expireVideoUpload,
  mintVideoUpload,
  parseMintBody,
  sweepExpiredVideoUploads,
  type VideoUploadRow,
  type VideoUploadStorage,
  type VideoUploadStore,
} from '../signed-upload';

const NOW = new Date('2026-11-12T00:00:00.000Z');
const USER = 'user-uuid-1';
const OTHER = 'user-uuid-2';

const MP4 = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2, 3, 4]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3, 4]);
const MOV = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20, 1, 2, 3, 4]);

function makeStore(
  rows: VideoUploadRow[] = [],
  liveUploads: Set<string> = new Set(),
): VideoUploadStore & { rows: Map<string, VideoUploadRow> } {
  const map = new Map(rows.map((r) => [r.id, { ...r }]));
  return {
    rows: map,
    async listLiveUploadIds(uploadIds) {
      return new Set([...liveUploads].filter((id) => uploadIds.includes(id)));
    },
    async isReferencedByPost(id) {
      return liveUploads.has(id);
    },
    async insertUpload(row) {
      map.set(row.id, { ...row });
      return { ...row };
    },
    async getUpload(id) {
      const row = map.get(id);
      return row === undefined ? null : { ...row };
    },
    async updateUpload(id, expectedStatus, patch, expectedExpiresAt) {
      const row = map.get(id);
      if (row === undefined || row.status !== expectedStatus) return false;
      if (expectedExpiresAt !== undefined && row.expires_at !== expectedExpiresAt) return false;
      map.set(id, { ...row, ...patch });
      return true;
    },
    async claimExpiredUpload(id, now) {
      const row = map.get(id);
      if (row === undefined || row.status === 'consumed' || Date.parse(row.expires_at) > now.getTime()) return false;
      map.set(id, { ...row, status: 'pending', expires_at: CLAIMED_UPLOAD_EXPIRY });
      return true;
    },
    async deleteUpload(id) {
      map.delete(id);
    },
    async listExpired(now, limit, onlyId) {
      return [...map.values()]
        .filter(
          (row) =>
            (row.status === 'pending' || row.status === 'ready') &&
            Date.parse(row.expires_at) <= now.getTime() &&
            (onlyId === undefined || row.id === onlyId),
        )
        .sort((a, b) => Date.parse(a.expires_at) - Date.parse(b.expires_at))
        .slice(0, limit)
        .map((row) => ({ id: row.id, storage_path: row.storage_path, status: row.status, expires_at: row.expires_at }));
    },
  };
}

function facts(bytes: Buffer) {
  return { sizeBytes: bytes.length, header: Buffer.from(bytes.subarray(0, 16)) };
}

function makeStorage(
  bytes: Buffer | null = MP4,
): VideoUploadStorage & { removed: string[][]; release: Mock<() => Promise<void>> } {
  const removed: string[][] = [];
  const release = vi.fn(async () => undefined);
  return {
    removed,
    release,
    async createSignedUploadUrl(path) {
      return { signedUrl: `https://storage.test/upload/${path}?token=t`, token: 'tok' };
    },
    async inspect() {
      return bytes === null ? null : facts(bytes);
    },
    async open() {
      return bytes === null ? null : { blob: new Blob([new Uint8Array(bytes)]), release };
    },
    async remove(paths) {
      removed.push(paths);
      return { error: null };
    },
  };
}

function row(overrides: Partial<VideoUploadRow> = {}): VideoUploadRow {
  return {
    id: 'upload-1',
    user_id: USER,
    storage_path: `${USER}/direct-uploads/upload-1.mp4`,
    declared_content_type: 'video/mp4',
    detected_content_type: null,
    size_bytes: null,
    status: 'pending',
    expires_at: new Date(NOW.getTime() + 60_000).toISOString(),
    created_at: NOW.toISOString(),
    consumed_at: null,
    ...overrides,
  };
}

describe('parseMintBody', () => {
  it('accepts an mp4 within the size limit', () => {
    expect(parseMintBody({ contentType: 'video/mp4', sizeBytes: 1024 })).toEqual({
      contentType: 'video/mp4',
      sizeBytes: 1024,
    });
  });

  it('accepts a JPEG or PNG image up to 8 MB', () => {
    expect(parseMintBody({ contentType: 'image/png', sizeBytes: 10 })).toEqual({ contentType: 'image/png', sizeBytes: 10 });
    expect(parseMintBody({ contentType: 'image/jpeg', sizeBytes: 8 * 1024 * 1024 })).toEqual({ contentType: 'image/jpeg', sizeBytes: 8 * 1024 * 1024 });
  });

  it('rejects an image declared over 8 MB with 413', () => {
    expect(() => parseMintBody({ contentType: 'image/jpeg', sizeBytes: 8 * 1024 * 1024 + 1 })).toThrow(
      expect.objectContaining({ status: 413, code: 'VIDEO_UPLOAD_TOO_LARGE', message: 'Image is too large. Maximum is 8 MB.' }),
    );
  });

  it('rejects any other content type', () => {
    expect(() => parseMintBody({ contentType: 'image/webp', sizeBytes: 10 })).toThrow(
      expect.objectContaining({ status: 400, code: 'VIDEO_UPLOAD_INVALID_CONTENT_TYPE' }),
    );
  });

  it('accepts exactly 200 MB and rejects one byte more with a clear code', () => {
    expect(MAX_VIDEO_UPLOAD_BYTES).toBe(200 * 1024 * 1024);
    expect(parseMintBody({ contentType: 'video/mp4', sizeBytes: MAX_VIDEO_UPLOAD_BYTES }).sizeBytes).toBe(MAX_VIDEO_UPLOAD_BYTES);
    expect(() => parseMintBody({ contentType: 'video/mp4', sizeBytes: MAX_VIDEO_UPLOAD_BYTES + 1 })).toThrow(
      expect.objectContaining({ status: 413, code: 'VIDEO_UPLOAD_TOO_LARGE', message: 'Video is too large. Maximum is 200 MB.' }),
    );
  });

  it('rejects zero, fractional and non-object bodies', () => {
    expect(() => parseMintBody({ contentType: 'video/mp4', sizeBytes: 0 })).toThrow(VideoUploadError);
    expect(() => parseMintBody({ contentType: 'video/mp4', sizeBytes: 1.5 })).toThrow(VideoUploadError);
    expect(() => parseMintBody(null)).toThrow(VideoUploadError);
    expect(() => parseMintBody({ sizeBytes: 10 })).toThrow(VideoUploadError);
  });
});

describe('mintVideoUpload', () => {
  it('creates a pending row bound to the caller and returns the signed upload URL', async () => {
    const store = makeStore();
    const storage = makeStorage();
    const result = await mintVideoUpload(store, storage, USER, { contentType: 'video/quicktime', sizeBytes: 99 }, NOW);
    expect(result.uploadId).toBeTruthy();
    expect(result.signedUrl).toContain('token=');
    expect(result.token).toBe('tok');
    expect(result.expiresAt).toBe(new Date(NOW.getTime() + 15 * 60 * 1000).toISOString());
    const stored = [...store.rows.values()][0];
    expect(stored?.user_id).toBe(USER);
    expect(stored?.status).toBe('pending');
    expect(stored?.storage_path.startsWith(`${USER}/direct-uploads/`)).toBe(true);
    expect(stored?.storage_path.endsWith('.mov')).toBe(true);
  });

  it('deletes the row when signing fails', async () => {
    const store = makeStore();
    const storage = makeStorage();
    storage.createSignedUploadUrl = async () => {
      throw new Error('no bucket');
    };
    await expect(
      mintVideoUpload(store, storage, USER, { contentType: 'video/mp4', sizeBytes: 1 }, NOW),
    ).rejects.toMatchObject({ status: 502, code: 'VIDEO_UPLOAD_SIGN_FAILED' });
    expect(store.rows.size).toBe(0);
  });

  it('keeps the storage error code when signing reports one', async () => {
    const store = makeStore();
    const storage = makeStorage();
    storage.createSignedUploadUrl = async () => {
      throw new VideoUploadError('Media storage is not configured on this server.', 503, 'STORAGE_NOT_CONFIGURED');
    };
    await expect(
      mintVideoUpload(store, storage, USER, { contentType: 'video/mp4', sizeBytes: 1 }, NOW),
    ).rejects.toMatchObject({ status: 503, code: 'STORAGE_NOT_CONFIGURED' });
    expect(store.rows.size).toBe(0);
  });

  it('signs the upload for the declared content type under the owner key layout', async () => {
    const storage = makeStorage();
    const sign = vi.spyOn(storage, 'createSignedUploadUrl');
    const result = await mintVideoUpload(makeStore(), storage, USER, { contentType: 'video/mp4', sizeBytes: 1 }, NOW);
    expect(sign).toHaveBeenCalledWith(`${USER}/direct-uploads/${result.uploadId}.mp4`, 'video/mp4', 15 * 60 * 1000);
  });

  it('still mints when the expiry sweep cannot list rows', async () => {
    const store = makeStore();
    store.listExpired = async () => {
      throw new Error('db down');
    };
    const result = await mintVideoUpload(store, makeStorage(), USER, { contentType: 'video/mp4', sizeBytes: 4 }, NOW);
    expect(result.signedUrl).toContain('token=');
    expect(store.rows.size).toBe(1);
  });
});

describe('upload row grace after the signed URL expires', () => {
  const MINUTE = 60 * 1000;
  const at = (minutes: number) => new Date(NOW.getTime() + minutes * MINUTE);
  const kinds = [
    { kind: 'media', contentType: 'video/mp4', bytes: MP4, urlMinutes: 15 },
    { kind: 'persona_photo', contentType: 'image/png', bytes: PNG, urlMinutes: 5 },
  ] as const;

  it.each(kinds)('keeps the $kind row 60 minutes past its URL', async ({ kind, contentType, bytes, urlMinutes }) => {
    const store = makeStore();
    const storage = makeStorage(bytes);
    const sign = vi.spyOn(storage, 'createSignedUploadUrl');
    const minted = await mintVideoUpload(store, storage, USER, { contentType, sizeBytes: 16 }, NOW, kind);
    expect(minted.expiresAt).toBe(at(urlMinutes).toISOString());
    expect(sign).toHaveBeenCalledWith(minted.storagePath, contentType, urlMinutes * MINUTE);
    expect(store.rows.get(minted.uploadId)?.expires_at).toBe(at(urlMinutes + 60).toISOString());
  });

  it.each(kinds)('completes a $kind PUT that ends after the URL expiry, with sweeps in between', async ({ kind, contentType, bytes, urlMinutes }) => {
    const store = makeStore();
    const storage = makeStorage(bytes);
    const { uploadId } = await mintVideoUpload(store, storage, USER, { contentType, sizeBytes: 16 }, NOW, kind);
    expect(await sweepExpiredVideoUploads(store, storage, at(urlMinutes))).toBe(0);
    expect(await expireVideoUpload(store, storage, uploadId, at(urlMinutes + 59))).toBe('not_expired');
    expect(storage.removed).toEqual([]);
    await expect(completeVideoUpload(store, storage, USER, uploadId, at(urlMinutes + 59))).resolves.toMatchObject({ status: 'ready' });
  });

  it.each(kinds)('sweeps an abandoned $kind upload once the grace ends', async ({ kind, contentType, bytes, urlMinutes }) => {
    const store = makeStore();
    const storage = makeStorage(bytes);
    const minted = await mintVideoUpload(store, storage, USER, { contentType, sizeBytes: 16 }, NOW, kind);
    expect(await sweepExpiredVideoUploads(store, storage, at(urlMinutes + 60))).toBe(1);
    expect(storage.removed).toEqual([[minted.storagePath]]);
    expect(store.rows.size).toBe(0);
  });
});

describe('sweepExpiredVideoUploads', () => {
  it('removes expired pending and ready objects and leaves the rest', async () => {
    const store = makeStore([
      row({ id: 'old-pending', storage_path: 'u/old-pending.mp4', expires_at: new Date(NOW.getTime() - 2_000).toISOString() }),
      row({
        id: 'old-ready',
        status: 'ready',
        storage_path: 'u/old-ready.mp4',
        expires_at: new Date(NOW.getTime() - 1_000).toISOString(),
      }),
      row({ id: 'fresh', storage_path: 'u/fresh.mp4' }),
      row({
        id: 'used',
        status: 'consumed',
        storage_path: 'u/used.mp4',
        expires_at: new Date(NOW.getTime() - 5_000).toISOString(),
      }),
    ]);
    const storage = makeStorage();
    const removed = await sweepExpiredVideoUploads(store, storage, NOW);
    expect(removed).toBe(2);
    expect(storage.removed).toEqual([['u/old-pending.mp4'], ['u/old-ready.mp4']]);
    expect([...store.rows.keys()].sort()).toEqual(['fresh', 'used']);
  });

  it('keeps a row when object removal fails or throws, and honors the batch limit', async () => {
    const store = makeStore([
      row({ id: 'busy', storage_path: 'u/busy.mp4', expires_at: new Date(NOW.getTime() - 3_000).toISOString() }),
      row({ id: 'throws', storage_path: 'u/throws.mp4', expires_at: new Date(NOW.getTime() - 2_000).toISOString() }),
      row({ id: 'ok', storage_path: 'u/ok.mp4', expires_at: new Date(NOW.getTime() - 1_000).toISOString() }),
    ]);
    const storage = makeStorage();
    storage.remove = async (paths) => {
      if (paths[0] === 'u/busy.mp4') return { error: { message: 'busy' } };
      if (paths[0] === 'u/throws.mp4') throw new Error('storage down');
      return { error: null };
    };
    expect(await sweepExpiredVideoUploads(store, storage, NOW, 1)).toBe(0);
    expect(store.rows.has('busy')).toBe(true);
    expect(await sweepExpiredVideoUploads(store, storage, NOW)).toBe(1);
    expect([...store.rows.keys()].sort()).toEqual(['busy', 'throws']);
    storage.remove = async () => ({ error: null });
    expect(await sweepExpiredVideoUploads(store, storage, new Date(NOW.getTime() + 11 * 60_000))).toBe(2);
  });
});

describe('sweepExpiredVideoUploads with scheduled uploads', () => {
  const HOUR = 60 * 60 * 1000;

  it('keeps an expired upload a live post still uses, held for 24h from now and never from the post time', async () => {
    const store = makeStore(
      [
        row({ id: 'scheduled', status: 'ready', storage_path: 'u/scheduled.mp4', expires_at: new Date(NOW.getTime() - 1_000).toISOString() }),
        row({ id: 'abandoned', status: 'ready', storage_path: 'u/abandoned.mp4', expires_at: new Date(NOW.getTime() - 2_000).toISOString() }),
      ],
      new Set(['scheduled']),
    );
    const storage = makeStorage();
    expect(await sweepExpiredVideoUploads(store, storage, NOW)).toBe(1);
    expect(storage.removed).toEqual([['u/abandoned.mp4']]);
    expect(store.rows.get('scheduled')?.expires_at).toBe(new Date(NOW.getTime() + 24 * HOUR).toISOString());
    expect(store.rows.has('abandoned')).toBe(false);
  });

  it('keeps an overdue scheduled upload alive for 24h from now so a late publish still finds it', async () => {
    const store = makeStore(
      [row({ id: 'late', status: 'ready', storage_path: 'u/late.mp4', expires_at: new Date(NOW.getTime() - 1_000).toISOString() })],
      new Set(['late']),
    );
    const storage = makeStorage();
    expect(await sweepExpiredVideoUploads(store, storage, NOW)).toBe(0);
    expect(storage.removed).toEqual([]);
    expect(store.rows.get('late')?.expires_at).toBe(new Date(NOW.getTime() + 24 * HOUR).toISOString());
  });

  it('keeps an approval hold past its expiry so a late approval still finds its media', async () => {
    const store = makeStore(
      [row({ id: 'held', status: 'ready', storage_path: 'u/held.mp4', expires_at: new Date(NOW.getTime() - 1_000).toISOString() })],
      new Set(['held']),
    );
    const storage = makeStorage();
    expect(await sweepExpiredVideoUploads(store, storage, NOW)).toBe(0);
    expect(storage.removed).toEqual([]);
    expect(store.rows.has('held')).toBe(true);
    expect(store.rows.get('held')?.expires_at).toBe(new Date(NOW.getTime() + 24 * HOUR).toISOString());
  });

  it('leaves an upload that a post claimed after the sweep listed it', async () => {
    const expired = row({ id: 'taken', status: 'ready', storage_path: 'u/taken.mp4', expires_at: new Date(NOW.getTime() - 1_000).toISOString() });
    const store = makeStore([expired]);
    const heldUntil = new Date(NOW.getTime() + 24 * HOUR).toISOString();
    store.listLiveUploadIds = async () => {
      await store.updateUpload('taken', 'ready', { expires_at: heldUntil });
      return new Set();
    };
    const storage = makeStorage();
    expect(await sweepExpiredVideoUploads(store, storage, NOW)).toBe(0);
    expect(storage.removed).toEqual([]);
    expect(store.rows.get('taken')).toMatchObject({ status: 'ready', expires_at: heldUntil });
  });

  it('refuses a post for an upload the sweep already claimed', async () => {
    const store = makeStore([
      row({ id: 'going', status: 'ready', storage_path: 'u/going.mp4', expires_at: new Date(NOW.getTime() - 1_000).toISOString() }),
    ]);
    const storage = makeStorage();
    let extended: boolean | null = null;
    storage.remove = async () => {
      extended = await store.updateUpload('going', 'ready', { expires_at: new Date(NOW.getTime() + HOUR).toISOString() });
      return { error: null };
    };
    expect(await sweepExpiredVideoUploads(store, storage, NOW)).toBe(1);
    expect(extended).toBe(false);
  });

  it('refuses to finish an upload the sweep already claimed', async () => {
    const store = makeStore([
      row({ id: 'late', status: 'pending', storage_path: 'u/late.mp4', expires_at: new Date(NOW.getTime() - 1_000).toISOString() }),
    ]);
    const verifying = makeStorage();
    verifying.inspect = async () => {
      await store.claimExpiredUpload('late', NOW);
      return facts(MP4);
    };
    const beforeExpiry = new Date(NOW.getTime() - HOUR);
    await expect(completeVideoUpload(store, verifying, USER, 'late', beforeExpiry)).rejects.toMatchObject({ code: 'VIDEO_UPLOAD_CONFLICT' });

    const refusedDuringRemoval = vi.fn();
    const storage = makeStorage();
    storage.remove = async () => {
      await completeVideoUpload(store, makeStorage(), USER, 'late', NOW).catch(refusedDuringRemoval);
      return { error: null };
    };
    expect(await sweepExpiredVideoUploads(store, storage, NOW)).toBe(1);
    expect(refusedDuringRemoval).toHaveBeenCalledWith(expect.objectContaining({ code: 'VIDEO_UPLOAD_EXPIRED' }));
  });

  it('reports failure when another sweep claims a live upload before the hold lands', async () => {
    const store = makeStore([
      row({ id: 'raced', status: 'ready', storage_path: 'u/raced.mp4', expires_at: new Date(NOW.getTime() - 1_000).toISOString() }),
    ]);
    store.listLiveUploadIds = async () => {
      await store.claimExpiredUpload('raced', NOW);
      return new Set(['raced']);
    };
    const storage = makeStorage();
    expect(await expireVideoUpload(store, storage, 'raced', NOW)).toBe('failed');
    expect(storage.removed).toEqual([]);
    expect(store.rows.get('raced')).toMatchObject({ status: 'pending', expires_at: CLAIMED_UPLOAD_EXPIRY });
  });

  it('keeps an upload a waiting post starts naming after the first live check', async () => {
    const store = makeStore([
      row({ id: 'bound-late', status: 'ready', storage_path: 'u/bound-late.mp4', expires_at: new Date(NOW.getTime() - 1_000).toISOString() }),
    ]);
    let checks = 0;
    store.listLiveUploadIds = async () => {
      checks += 1;
      return checks === 1 ? new Set() : new Set(['bound-late']);
    };
    const storage = makeStorage();
    expect(await sweepExpiredVideoUploads(store, storage, NOW)).toBe(0);
    expect(storage.removed).toEqual([]);
    expect(store.rows.get('bound-late')).toMatchObject({
      status: 'ready',
      expires_at: new Date(NOW.getTime() + 24 * HOUR).toISOString(),
    });
  });

  it('holds a pending upload a waiting post names, without marking it ready', async () => {
    const store = makeStore(
      [row({ id: 'still-pending', status: 'pending', storage_path: 'u/still-pending.mp4', expires_at: new Date(NOW.getTime() - 1_000).toISOString() })],
      new Set(['still-pending']),
    );
    const storage = makeStorage();
    expect(await sweepExpiredVideoUploads(store, storage, NOW)).toBe(0);
    expect(storage.removed).toEqual([]);
    expect(store.rows.get('still-pending')).toMatchObject({
      status: 'pending',
      expires_at: new Date(NOW.getTime() + 24 * HOUR).toISOString(),
    });
  });

  it('restores a claimed upload a waiting post names instead of removing it', async () => {
    const store = makeStore(
      [row({ id: 'claimed-live', status: 'pending', storage_path: 'u/claimed-live.mp4', expires_at: CLAIMED_UPLOAD_EXPIRY })],
      new Set(['claimed-live']),
    );
    const storage = makeStorage();
    expect(await sweepExpiredVideoUploads(store, storage, NOW)).toBe(0);
    expect(storage.removed).toEqual([]);
    expect(store.rows.get('claimed-live')).toMatchObject({
      status: 'ready',
      expires_at: new Date(NOW.getTime() + 24 * HOUR).toISOString(),
    });
  });

  it('removes nothing when the live-post lookup fails', async () => {
    const store = makeStore([
      row({ id: 'maybe', status: 'ready', storage_path: 'u/maybe.mp4', expires_at: new Date(NOW.getTime() - 1_000).toISOString() }),
    ]);
    store.listLiveUploadIds = async () => {
      throw new Error('db down');
    };
    const storage = makeStorage();
    await expect(sweepExpiredVideoUploads(store, storage, NOW)).rejects.toThrow('db down');
    expect(storage.removed).toEqual([]);
    expect(store.rows.has('maybe')).toBe(true);
  });
});

describe('expireVideoUpload', () => {
  const HOUR = 60 * 60 * 1000;
  const past = new Date(NOW.getTime() - 1_000).toISOString();

  it('removes that one expired unused upload and nothing else', async () => {
    const store = makeStore([
      row({ id: 'target', status: 'ready', storage_path: 'u/target.mp4', expires_at: past }),
      row({ id: 'other', status: 'ready', storage_path: 'u/other.mp4', expires_at: past }),
    ]);
    const storage = makeStorage();
    expect(await expireVideoUpload(store, storage, 'target', NOW)).toBe('removed');
    expect(storage.removed).toEqual([['u/target.mp4']]);
    expect([...store.rows.keys()]).toEqual(['other']);
  });

  it('does nothing on an early fire, or for a missing row', async () => {
    const store = makeStore([
      row({ id: 'fresh', storage_path: 'u/fresh.mp4' }),
      row({ id: 'used', status: 'consumed', storage_path: 'u/used.mp4', expires_at: new Date(NOW.getTime() + 1_000).toISOString() }),
    ]);
    const storage = makeStorage();
    expect(await expireVideoUpload(store, storage, 'fresh', NOW)).toBe('not_expired');
    expect(await expireVideoUpload(store, storage, 'used', NOW)).toBe('not_expired');
    expect(await expireVideoUpload(store, storage, 'gone', NOW)).toBe('not_expired');
    expect(storage.removed).toEqual([]);
    expect(store.rows.size).toBe(2);
  });

  it('removes a file that arrived after the upload was used, and keeps the record of the use', async () => {
    const store = makeStore();
    const storage = makeStorage();
    const minted = await mintVideoUpload(store, storage, USER, { contentType: 'video/mp4', sizeBytes: 16 }, NOW);
    await completeVideoUpload(store, storage, USER, minted.uploadId, NOW);
    const claimed = await claimUploadForPublish(store, storage, USER, minted.uploadId, NOW, ['youtube']);
    await claimed.release();
    await storage.remove([minted.storagePath]);
    storage.removed.length = 0;

    const rowExpiry = new Date(store.rows.get(minted.uploadId)?.expires_at ?? NaN);
    expect(rowExpiry.getTime()).toBeGreaterThan(Date.parse(minted.expiresAt));
    expect(await expireVideoUpload(store, storage, minted.uploadId, rowExpiry)).toBe('removed');
    expect(storage.removed).toEqual([[minted.storagePath]]);
    expect(store.rows.get(minted.uploadId)?.status).toBe('consumed');
  });

  it('leaves the file of a used upload to the post that still points at it', async () => {
    const store = makeStore([row({ id: 'used', status: 'consumed', expires_at: past })], new Set(['used']));
    const storage = makeStorage();
    expect(await expireVideoUpload(store, storage, 'used', NOW)).toBe('kept');
    expect(storage.removed).toEqual([]);
  });

  it('reports a late file that could not be removed', async () => {
    const store = makeStore([row({ id: 'used', status: 'consumed', expires_at: past })]);
    const storage = makeStorage();
    storage.remove = async () => ({ error: { message: 'storage down' } });
    expect(await expireVideoUpload(store, storage, 'used', NOW)).toBe('failed');
  });

  it('keeps an upload a live post still uses and holds it like the sweep', async () => {
    const store = makeStore(
      [row({ id: 'scheduled', status: 'ready', storage_path: 'u/scheduled.mp4', expires_at: past })],
      new Set(['scheduled']),
    );
    const storage = makeStorage();
    expect(await expireVideoUpload(store, storage, 'scheduled', NOW)).toBe('kept');
    expect(storage.removed).toEqual([]);
    expect(store.rows.get('scheduled')?.expires_at).toBe(new Date(NOW.getTime() + 24 * HOUR).toISOString());
  });

  it('answers failed and keeps the row when the object cannot be removed', async () => {
    const store = makeStore([row({ id: 'busy', status: 'ready', storage_path: 'u/busy.mp4', expires_at: past })]);
    const storage = makeStorage();
    storage.remove = async () => ({ error: { message: 'busy' } });
    expect(await expireVideoUpload(store, storage, 'busy', NOW)).toBe('failed');
    expect(store.rows.has('busy')).toBe(true);
  });
});

describe('completeVideoUpload', () => {
  it('marks a verified mp4 ready with the detected type and real size', async () => {
    const store = makeStore([row()]);
    const result = await completeVideoUpload(store, makeStorage(MP4), USER, 'upload-1', NOW);
    expect(result).toMatchObject({ uploadId: 'upload-1', status: 'ready', contentType: 'video/mp4', sizeBytes: MP4.length });
    expect(store.rows.get('upload-1')?.status).toBe('ready');
  });

  it('is idempotent for an already-ready upload', async () => {
    const store = makeStore([row({ status: 'ready', detected_content_type: 'video/mp4', size_bytes: MP4.length })]);
    const result = await completeVideoUpload(store, makeStorage(), USER, 'upload-1', NOW);
    expect(result.status).toBe('ready');
  });

  it('falls back to the declared type, then mp4, when a ready upload has no detected type', async () => {
    const declared = await completeVideoUpload(
      makeStore([row({ status: 'ready', detected_content_type: null, declared_content_type: 'video/quicktime', size_bytes: null })]),
      makeStorage(),
      USER,
      'upload-1',
      NOW,
    );
    expect(declared).toMatchObject({ contentType: 'video/quicktime', sizeBytes: 0 });

    const fallback = await completeVideoUpload(
      makeStore([row({ status: 'ready', detected_content_type: null, declared_content_type: null, size_bytes: null })]),
      makeStorage(),
      USER,
      'upload-1',
      NOW,
    );
    expect(fallback.contentType).toBe('video/mp4');
  });

  it('returns 404 for unknown and foreign-owned uploads', async () => {
    const store = makeStore([row()]);
    await expect(completeVideoUpload(store, makeStorage(), USER, 'nope', NOW)).rejects.toMatchObject({ status: 404 });
    await expect(completeVideoUpload(store, makeStorage(), OTHER, 'upload-1', NOW)).rejects.toMatchObject({ status: 404 });
  });

  it('rejects expired, consumed, non-video and mismatched uploads', async () => {
    const expiredStorage = makeStorage();
    await expect(
      completeVideoUpload(makeStore([row({ expires_at: new Date(NOW.getTime() - 1).toISOString() })]), expiredStorage, USER, 'upload-1', NOW),
    ).rejects.toMatchObject({ status: 410 });
    expect(expiredStorage.removed).toEqual([[`${USER}/direct-uploads/upload-1.mp4`]]);
    const junk = makeStorage(Buffer.from('not a video at all......'));
    await expect(
      completeVideoUpload(makeStore([row()]), junk, USER, 'upload-1', NOW),
    ).rejects.toMatchObject({ status: 400 });
    expect(junk.removed).toEqual([[`${USER}/direct-uploads/upload-1.mp4`]]);
    await expect(
      completeVideoUpload(makeStore([row({ status: 'consumed' })]), makeStorage(), USER, 'upload-1', NOW),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      completeVideoUpload(makeStore([row()]), makeStorage(MOV), USER, 'upload-1', NOW),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects a missing storage object as 400', async () => {
    await expect(completeVideoUpload(makeStore([row()]), makeStorage(null), USER, 'upload-1', NOW)).rejects.toMatchObject({
      status: 400,
    });
  });

  it('rejects an empty upload and deletes the object', async () => {
    const storage = makeStorage(Buffer.alloc(0));
    await expect(completeVideoUpload(makeStore([row()]), storage, USER, 'upload-1', NOW)).rejects.toMatchObject({
      status: 400,
      code: 'VIDEO_UPLOAD_FILE_EMPTY',
    });
    expect(storage.removed).toEqual([[`${USER}/direct-uploads/upload-1.mp4`]]);
  });

  it('rejects an upload over 200 MB by its stored size and deletes the object', async () => {
    const storage = makeStorage();
    storage.inspect = async () => ({ sizeBytes: MAX_VIDEO_UPLOAD_BYTES + 1, header: MP4 });
    await expect(completeVideoUpload(makeStore([row()]), storage, USER, 'upload-1', NOW)).rejects.toMatchObject({
      status: 413,
      code: 'VIDEO_UPLOAD_TOO_LARGE',
    });
    expect(storage.removed).toEqual([[`${USER}/direct-uploads/upload-1.mp4`]]);
  });

  it('verifies the upload without opening the whole object', async () => {
    const storage = makeStorage();
    const open = vi.spyOn(storage, 'open');
    await completeVideoUpload(makeStore([row()]), storage, USER, 'upload-1', NOW);
    expect(open).not.toHaveBeenCalled();
  });

  it('rejects a complete that lost the pending-to-ready race', async () => {
    const store = makeStore([row()]);
    store.updateUpload = async () => false;
    await expect(completeVideoUpload(store, makeStorage(MP4), USER, 'upload-1', NOW)).rejects.toMatchObject({
      status: 409,
      code: 'VIDEO_UPLOAD_CONFLICT',
    });
    expect(store.rows.get('upload-1')?.status).toBe('pending');
  });
});

describe('image uploads', () => {
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3]);

  it('mints an image upload with a .jpg path and the 8 MB ceiling', async () => {
    const result = await mintVideoUpload(makeStore(), makeStorage(), USER, { contentType: 'image/jpeg', sizeBytes: 14 }, NOW);
    expect(result.storagePath.endsWith('.jpg')).toBe(true);
    expect(result.maxBytes).toBe(8 * 1024 * 1024);
  });

  it('completes an image upload by its magic bytes', async () => {
    const store = makeStore([row({ declared_content_type: 'image/jpeg', storage_path: `${USER}/direct-uploads/upload-1.jpg` })]);
    const done = await completeVideoUpload(store, makeStorage(JPEG), USER, 'upload-1', NOW);
    expect(done).toEqual({ uploadId: 'upload-1', status: 'ready', contentType: 'image/jpeg', sizeBytes: JPEG.length });
  });

  it('refuses an image object over 8 MB at completion, whatever was declared', async () => {
    const big = Buffer.alloc(8 * 1024 * 1024 + 1);
    JPEG.copy(big);
    const store = makeStore([row({ declared_content_type: 'image/jpeg' })]);
    await expect(completeVideoUpload(store, makeStorage(big), USER, 'upload-1', NOW)).rejects.toMatchObject({ status: 413 });
    expect(store.rows.get('upload-1')?.status).toBe('pending');
  });

  it('refuses to claim an image upload for a video-only network and leaves it ready', async () => {
    const store = makeStore([row({ status: 'ready', declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' })]);
    const storage = makeStorage(JPEG);
    await expect(claimUploadForPublish(store, storage, USER, 'upload-1', NOW, ['instagram', '3speak'])).rejects.toMatchObject({
      status: 400,
      code: 'IMAGE_PROVIDER_UNSUPPORTED',
      message: 'This upload is an image: 3speak publishes video only. Images go to instagram, bluesky, linkedin, threads, facebook, pinterest, telegram, tumblr, ghost, wordpress, mastodon, devto, hashnode.',
    });
    expect(store.rows.get('upload-1')?.status).toBe('ready');
    expect(storage.removed).toEqual([]);
  });

  it('claims an image upload for image networks', async () => {
    const store = makeStore([row({ status: 'ready', declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' })]);
    const claimed = await claimUploadForPublish(store, makeStorage(JPEG), USER, 'upload-1', NOW, ['bluesky', 'pinterest', 'instagram', 'ghost']);
    expect(claimed.contentType).toBe('image/jpeg');
    expect(store.rows.get('upload-1')?.status).toBe('consumed');
  });

  it('keeps non-social providers out of the video guard but rejects them for images', () => {
    const videoRow = row({ status: 'ready', declared_content_type: 'video/mp4', detected_content_type: 'video/mp4' });
    expect(() => assertUploadFitsProviders(videoRow, ['kick', 'unknown-provider'])).not.toThrow();

    const imageRow = row({ status: 'ready', declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' });
    expect(() => assertUploadFitsProviders(imageRow, ['kick'])).toThrowError(
      expect.objectContaining({ status: 400, code: 'IMAGE_PROVIDER_UNSUPPORTED' }),
    );
  });

  it('claims an image upload for Dev.to and rejects a video upload for Dev.to', async () => {
    const imageStore = makeStore([row({ status: 'ready', declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' })]);
    const claimed = await claimUploadForPublish(imageStore, makeStorage(JPEG), USER, 'upload-1', NOW, ['devto']);
    expect(claimed.contentType).toBe('image/jpeg');
    expect(imageStore.rows.get('upload-1')?.status).toBe('consumed');

    const videoStore = makeStore([row({ status: 'ready', declared_content_type: 'video/mp4', detected_content_type: 'video/mp4' })]);
    const storage = makeStorage(MP4);
    await expect(claimUploadForPublish(videoStore, storage, USER, 'upload-1', NOW, ['devto'])).rejects.toMatchObject({
      status: 400,
      code: 'VIDEO_PROVIDER_UNSUPPORTED',
      message: 'This upload is a video: devto accepts images only. Upload a JPEG or PNG image instead.',
    });
    expect(videoStore.rows.get('upload-1')?.status).toBe('ready');
  });

  it('refuses to claim a video upload for Ghost and leaves it ready', async () => {
    const store = makeStore([row({ status: 'ready', declared_content_type: 'video/mp4', detected_content_type: 'video/mp4', size_bytes: MP4.length })]);
    const storage = makeStorage(MP4);
    await expect(claimUploadForPublish(store, storage, USER, 'upload-1', NOW, ['ghost'])).rejects.toMatchObject({
      status: 400,
      code: 'VIDEO_PROVIDER_UNSUPPORTED',
      message: 'This upload is a video: ghost accepts images only. Upload a JPEG or PNG image instead.',
    });
    expect(store.rows.get('upload-1')?.status).toBe('ready');
    expect(storage.removed).toEqual([]);
  });
});

describe('claimUploadForPublish', () => {
  it('claims a ready upload exactly once and returns its bytes', async () => {
    const store = makeStore([row({ status: 'ready', detected_content_type: 'video/mp4', size_bytes: MP4.length })]);
    const first = await claimUploadForPublish(store, makeStorage(MP4), USER, 'upload-1', NOW, ['instagram']);
    expect(Buffer.from(await first.media.arrayBuffer()).equals(MP4)).toBe(true);
    expect(first.contentType).toBe('video/mp4');
    expect(store.rows.get('upload-1')?.status).toBe('consumed');
    await expect(claimUploadForPublish(store, makeStorage(MP4), USER, 'upload-1', NOW, ['instagram'])).rejects.toMatchObject({
      status: 409,
    });
  });

  it('rejects pending, expired and foreign uploads without consuming them', async () => {
    const pending = makeStore([row()]);
    await expect(claimUploadForPublish(pending, makeStorage(), USER, 'upload-1', NOW, ['instagram'])).rejects.toMatchObject({ status: 409 });
    expect(pending.rows.get('upload-1')?.status).toBe('pending');

    const expired = makeStore([
      row({ status: 'ready', expires_at: new Date(NOW.getTime() - 1).toISOString(), detected_content_type: 'video/mp4' }),
    ]);
    const expiredStorage = makeStorage();
    await expect(claimUploadForPublish(expired, expiredStorage, USER, 'upload-1', NOW, ['instagram'])).rejects.toMatchObject({ status: 410 });
    expect(expired.rows.get('upload-1')?.status).toBe('ready');
    expect(expiredStorage.removed).toEqual([[`${USER}/direct-uploads/upload-1.mp4`]]);

    const ready = makeStore([row({ status: 'ready', detected_content_type: 'video/mp4' })]);
    await expect(claimUploadForPublish(ready, makeStorage(), OTHER, 'upload-1', NOW, ['instagram'])).rejects.toMatchObject({ status: 404 });
  });

  it('hands the opened file to the caller and releases it only when asked', async () => {
    const storage = makeStorage();
    const store = makeStore([row({ status: 'ready', detected_content_type: 'video/mp4' })]);
    const claimed = await claimUploadForPublish(store, storage, USER, 'upload-1', NOW, ['instagram']);
    expect(storage.release).not.toHaveBeenCalled();
    await claimed.release();
    expect(storage.release).toHaveBeenCalledTimes(1);
  });

  it('re-verifies the bytes it opened, so a file swapped after inspection is refused and released', async () => {
    const storage = makeStorage();
    storage.open = async () => ({ blob: new Blob(['not a video at all......']), release: storage.release });
    const store = makeStore([row({ status: 'ready', detected_content_type: 'video/mp4' })]);
    await expect(claimUploadForPublish(store, storage, USER, 'upload-1', NOW, ['instagram'])).rejects.toMatchObject({
      status: 400,
      code: 'VIDEO_UPLOAD_CONTENT_UNRECOGNIZED',
    });
    expect(storage.release).toHaveBeenCalledTimes(1);
    expect(storage.removed).toEqual([[`${USER}/direct-uploads/upload-1.mp4`]]);
    expect(store.rows.get('upload-1')?.status).toBe('ready');
  });

  it('reports a missing file when the object vanishes between inspection and download', async () => {
    const storage = makeStorage();
    storage.open = async () => null;
    const store = makeStore([row({ status: 'ready', detected_content_type: 'video/mp4' })]);
    await expect(claimUploadForPublish(store, storage, USER, 'upload-1', NOW, ['instagram'])).rejects.toMatchObject({
      code: 'VIDEO_UPLOAD_FILE_MISSING',
    });
    expect(store.rows.get('upload-1')?.status).toBe('ready');
  });

  it('rejects a claim that lost the ready-to-consumed race', async () => {
    const store = makeStore([row({ status: 'ready', detected_content_type: 'video/mp4', size_bytes: MP4.length })]);
    store.updateUpload = async () => false;
    const storage = makeStorage(MP4);
    await expect(claimUploadForPublish(store, storage, USER, 'upload-1', NOW, ['instagram'])).rejects.toMatchObject({
      status: 409,
      code: 'VIDEO_UPLOAD_CONSUMED',
    });
    expect(storage.release).toHaveBeenCalledTimes(1);
    expect(store.rows.get('upload-1')?.status).toBe('ready');
  });
});
