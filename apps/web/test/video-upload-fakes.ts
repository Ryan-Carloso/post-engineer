import type { VideoUploadRow, VideoUploadStorage, VideoUploadStore } from '@/lib/videos/signed-upload';
import { CLAIMED_UPLOAD_EXPIRY } from '@/lib/videos/signed-upload-store';

export type FakeStore = VideoUploadStore & { rows: Map<string, VideoUploadRow> };
export type FakeStorage = VideoUploadStorage & { removed: string[][]; signed: Array<{ path: string; contentType: string; ttlMs: number }> };

export function fakeUploadStore(rows: VideoUploadRow[] = []): FakeStore {
  const map = new Map(rows.map((r) => [r.id, { ...r }]));
  return {
    rows: map,
    async listLiveUploadIds() {
      return new Set<string>();
    },
    async isReferencedByPost() {
      return false;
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
    async listExpired() {
      return [];
    },
  };
}

export function fakeUploadStorage(bytes: Buffer | null, sizeBytes: number = bytes === null ? 0 : bytes.length): FakeStorage {
  const removed: string[][] = [];
  const signed: FakeStorage['signed'] = [];
  return {
    removed,
    signed,
    async createSignedUploadUrl(path, contentType, ttlMs) {
      signed.push({ path, contentType, ttlMs });
      return { signedUrl: `https://r2.test/${path}?X-Amz-Signature=sig`, token: 'sig' };
    },
    async inspect() {
      return bytes === null ? null : { sizeBytes, header: Buffer.from(bytes.subarray(0, 16)) };
    },
    async open() {
      return bytes === null ? null : { blob: new Blob([new Uint8Array(bytes)]), release: async () => undefined };
    },
    async remove(paths) {
      removed.push(paths);
      return { error: null };
    },
  };
}
