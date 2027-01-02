import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoUploadRow, VideoUploadStore } from '@/lib/videos/signed-upload';

const UPLOAD = '00000000-0000-4000-8000-0000000000a1';
const SLOT = '00000000-0000-4000-8000-0000000000b1';
const FIRED = new Date('2030-01-01T00:00:00.000Z');
const HOUR = 60 * 60 * 1000;

const h = vi.hoisted(() => ({
  rows: new Map<string, VideoUploadRow>(),
  liveUploads: new Set<string>(),
  removed: [] as string[][],
  expireSlotMedia: vi.fn(),
  syncUploadExpiry: vi.fn(async () => 'scheduled'),
  syncSlotMediaExpiry: vi.fn(async () => 'scheduled'),
}));

function fakeStore(): VideoUploadStore {
  return {
    insertUpload: async (row) => row,
    getUpload: async (id) => h.rows.get(id) ?? null,
    updateUpload: async (id, expected, patch) => {
      const row = h.rows.get(id);
      if (row === undefined || row.status !== expected) return false;
      h.rows.set(id, { ...row, ...patch });
      return true;
    },
    claimExpiredUpload: async (id, now) => {
      const row = h.rows.get(id);
      if (row === undefined || row.status === 'consumed' || Date.parse(row.expires_at) > now.getTime()) return false;
      h.rows.set(id, { ...row, status: 'pending', expires_at: '1970-01-01T00:00:00.000Z' });
      return true;
    },
    deleteUpload: async (id) => {
      h.rows.delete(id);
    },
    listExpired: async (now, limit, onlyId) =>
      [...h.rows.values()]
        .filter((row) => ['pending', 'ready'].includes(row.status) && Date.parse(row.expires_at) <= now.getTime())
        .filter((row) => onlyId === undefined || row.id === onlyId)
        .slice(0, limit),
    isReferencedByPost: async (id) => h.liveUploads.has(id),
    listLiveUploadIds: async (ids) => new Set([...h.liveUploads].filter((id) => ids.includes(id))),
  };
}

vi.mock('@/lib/videos/signed-upload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/videos/signed-upload')>()),
  createSupabaseVideoUploadStore: () => fakeStore(),
}));
vi.mock('@/lib/videos/upload-storage', () => ({
  createVideoUploadStorage: () => ({
    remove: async (paths: string[]) => {
      h.removed.push(paths);
      return { error: null };
    },
  }),
}));
vi.mock('@/lib/publisher/slot-media-sweep', () => ({ expireSlotMedia: h.expireSlotMedia }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({ service: true }) }));
vi.mock('@/lib/dispatch/media-expiry', () => ({
  syncUploadExpiry: h.syncUploadExpiry,
  syncSlotMediaExpiry: h.syncSlotMediaExpiry,
}));

import { answerMediaFire } from '@/lib/dispatch/media-fire';

function upload(overrides: Partial<VideoUploadRow>): VideoUploadRow {
  return {
    id: UPLOAD,
    user_id: 'u',
    storage_path: 'u/direct-uploads/a1.mp4',
    declared_content_type: 'video/mp4',
    detected_content_type: 'video/mp4',
    size_bytes: 1,
    status: 'ready',
    expires_at: FIRED.toISOString(),
    created_at: FIRED.toISOString(),
    consumed_at: null,
    ...overrides,
  };
}

beforeEach(() => {
  h.rows.clear();
  h.liveUploads.clear();
  h.removed.length = 0;
  vi.clearAllMocks();
});

describe('answerMediaFire for a video upload', () => {
  it('deletes the upload when its alarm fires at its expiry and nothing uses it', async () => {
    h.rows.set(UPLOAD, upload({}));
    expect(await answerMediaFire({ mediaKind: 'video_upload', id: UPLOAD }, FIRED, new Date(FIRED.getTime() - 5))).toBe('removed');
    expect(h.removed).toEqual([['u/direct-uploads/a1.mp4']]);
    expect(h.rows.has(UPLOAD)).toBe(false);
  });

  it('extends an upload a waiting post still needs instead of deleting it', async () => {
    h.rows.set(UPLOAD, upload({}));
    h.liveUploads.add(UPLOAD);
    expect(await answerMediaFire({ mediaKind: 'video_upload', id: UPLOAD }, FIRED, FIRED)).toBe('kept');
    expect(h.removed).toEqual([]);
    expect(h.rows.get(UPLOAD)?.expires_at).toBe(new Date(FIRED.getTime() + 24 * HOUR).toISOString());
  });

  it('ignores an early fire and moves the alarm to the current expiry', async () => {
    h.rows.set(UPLOAD, upload({ expires_at: new Date(FIRED.getTime() + HOUR).toISOString() }));
    expect(await answerMediaFire({ mediaKind: 'video_upload', id: UPLOAD }, FIRED, FIRED)).toBe('not_expired');
    expect(h.removed).toEqual([]);
    expect(h.syncUploadExpiry).toHaveBeenCalledWith(UPLOAD, FIRED);
  });

  it('removes the file again when the upload was used and no post points at it', async () => {
    h.rows.set(UPLOAD, upload({ status: 'consumed' }));
    expect(await answerMediaFire({ mediaKind: 'video_upload', id: UPLOAD }, FIRED, FIRED)).toBe('removed');
    expect(h.removed).toEqual([['u/direct-uploads/a1.mp4']]);
    expect(h.rows.get(UPLOAD)?.status).toBe('consumed');
  });

  it('does nothing for a missing upload', async () => {
    expect(await answerMediaFire({ mediaKind: 'video_upload', id: UPLOAD }, FIRED, FIRED)).toBe('not_expired');
    expect(h.removed).toEqual([]);
  });
});

describe('answerMediaFire for a slot image', () => {
  it('expires the slot image at the later of now and the alarm time', async () => {
    h.expireSlotMedia.mockResolvedValue('removed');
    const now = new Date(FIRED.getTime() - 10);
    expect(await answerMediaFire({ mediaKind: 'slot_image', id: SLOT }, FIRED, now)).toBe('removed');
    expect(h.expireSlotMedia).toHaveBeenCalledWith({ service: true }, SLOT, FIRED);
    expect(h.syncSlotMediaExpiry).not.toHaveBeenCalled();
  });

  it('re-arms an image whose expiry moved, and reports a failed removal', async () => {
    h.expireSlotMedia.mockResolvedValueOnce('not_expired').mockResolvedValueOnce('failed');
    expect(await answerMediaFire({ mediaKind: 'slot_image', id: SLOT }, FIRED, FIRED)).toBe('not_expired');
    expect(h.syncSlotMediaExpiry).toHaveBeenCalledWith(SLOT, FIRED);
    expect(await answerMediaFire({ mediaKind: 'slot_image', id: SLOT }, FIRED, FIRED)).toBe('failed');
  });
});
