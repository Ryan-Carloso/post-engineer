import 'server-only';

import { randomUUID } from 'node:crypto';

import { detectMagicMimeType } from '@/lib/media/magic-bytes';
import type { MediaFile } from '@/lib/storage/media-file';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import {
  MAX_IMAGE_UPLOAD_BYTES,
  MAX_PERSONA_PHOTO_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
  PERSONA_PHOTO_CONTENT_TYPES,
  PERSONA_PHOTO_CONTENT_TYPE_MESSAGE,
  PERSONA_PHOTO_TOO_LARGE_MESSAGE,
  type PersonaPhotoContentType,
  VIDEO_TOO_LARGE_MESSAGE,
  UPLOAD_CONTENT_TYPE_MESSAGE,
  UPLOAD_CONTENT_TYPES,
  isImageUploadContentType,
  type UploadContentType,
  type VideoUploadContentType,
} from '@/lib/contracts/videos';
import { IMAGE_PROVIDERS, isImageProvider } from '@/lib/contracts/providers';
import { SCHEDULED_UPLOAD_EXPIRY_MS } from '@/lib/videos/upload-expiry';
import { listLiveUploadSlotTimes } from '@/lib/videos/scheduled-upload-slots';
import { syncMediaExpiry } from '@/lib/dispatch/media-expiry';

export { MAX_PERSONA_PHOTO_BYTES, MAX_VIDEO_UPLOAD_BYTES, type UploadContentType, type VideoUploadContentType };

export const VIDEO_UPLOAD_TTL_MS = 15 * 60 * 1000;
export const PERSONA_PHOTO_UPLOAD_TTL_MS = 5 * 60 * 1000;
export type SignedUploadKind = 'media' | 'persona_photo';
type SignedContentType = UploadContentType | PersonaPhotoContentType;

const KIND_DIRECTORIES: Record<SignedUploadKind, string> = {
  media: 'direct-uploads',
  persona_photo: 'persona-photos',
};

export function signedUploadKindOf(row: Pick<VideoUploadRow, 'storage_path'>): SignedUploadKind {
  return row.storage_path.split('/')[1] === KIND_DIRECTORIES.persona_photo ? 'persona_photo' : 'media';
}
const VIDEO_UPLOAD_SWEEP_LIMIT = 20;
export const UPLOAD_HEADER_BYTES = 16;
export const VIDEO_UPLOAD_STATUSES = ['pending', 'ready', 'consumed'] as const;

type VideoUploadStatus = (typeof VIDEO_UPLOAD_STATUSES)[number];

export interface VideoUploadRow {
  id: string;
  user_id: string;
  storage_path: string;
  declared_content_type: string | null;
  detected_content_type: string | null;
  size_bytes: number | null;
  status: VideoUploadStatus;
  expires_at: string;
  created_at: string;
  consumed_at: string | null;
}

export class VideoUploadError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'VideoUploadError';
  }
}

export interface VideoUploadStore {
  insertUpload(row: VideoUploadRow): Promise<VideoUploadRow>;
  getUpload(id: string): Promise<VideoUploadRow | null>;
  updateUpload(
    id: string,
    expectedStatus: VideoUploadStatus,
    patch: Partial<VideoUploadRow>,
  ): Promise<boolean>;
  deleteUpload(id: string): Promise<void>;
  listExpired(
    now: Date,
    limit: number,
    onlyId?: string,
  ): Promise<Array<Pick<VideoUploadRow, 'id' | 'storage_path'>>>;
  listLiveSlotTimes(uploadIds: readonly string[]): Promise<Map<string, string>>;
}

export interface StoredUploadFacts {
  sizeBytes: number;
  header: Buffer;
}

export interface VideoUploadStorage {
  createSignedUploadUrl(path: string, contentType: SignedContentType, ttlMs: number): Promise<{ signedUrl: string; token: string }>;
  inspect(path: string): Promise<StoredUploadFacts | null>;
  inspectRanged?(path: string): Promise<StoredUploadFacts | null>;
  open(path: string, maxBytes: number): Promise<MediaFile | null>;
  remove(paths: string[]): Promise<{ error: { message: string } | null }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const EXTENSIONS: Record<SignedContentType, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function extensionFor(contentType: SignedContentType): string {
  return EXTENSIONS[contentType];
}

function maxUploadBytes(contentType: UploadContentType): number {
  return isImageUploadContentType(contentType) ? MAX_IMAGE_UPLOAD_BYTES : MAX_VIDEO_UPLOAD_BYTES;
}

export function tooLarge(contentType: UploadContentType): VideoUploadError {
  return isImageUploadContentType(contentType)
    ? new VideoUploadError('Image is too large. Maximum is 8 MB.', 413, 'VIDEO_UPLOAD_TOO_LARGE')
    : new VideoUploadError(VIDEO_TOO_LARGE_MESSAGE, 413, 'VIDEO_UPLOAD_TOO_LARGE');
}

export function parseMintBody(body: unknown): { contentType: UploadContentType; sizeBytes: number } {
  if (!isRecord(body)) {
    throw new VideoUploadError('A JSON body with contentType and sizeBytes is required.', 400, 'VIDEO_UPLOAD_INVALID_BODY');
  }
  const { contentType, sizeBytes } = body;
  if (
    typeof contentType !== 'string' ||
    !(UPLOAD_CONTENT_TYPES as readonly string[]).includes(contentType)
  ) {
    throw new VideoUploadError(UPLOAD_CONTENT_TYPE_MESSAGE, 400, 'VIDEO_UPLOAD_INVALID_CONTENT_TYPE');
  }
  const declared = contentType as UploadContentType;
  if (typeof sizeBytes !== 'number' || !Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw new VideoUploadError('sizeBytes must be a positive integer.', 400, 'VIDEO_UPLOAD_INVALID_SIZE');
  }
  if (sizeBytes > maxUploadBytes(declared)) throw tooLarge(declared);
  return { contentType: declared, sizeBytes };
}

export function parsePersonaPhotoMintBody(body: unknown): { contentType: PersonaPhotoContentType; sizeBytes: number } {
  if (!isRecord(body)) {
    throw new VideoUploadError('A JSON body with contentType and sizeBytes is required.', 400, 'VIDEO_UPLOAD_INVALID_BODY');
  }
  const { contentType, sizeBytes } = body;
  if (typeof contentType !== 'string' || !(PERSONA_PHOTO_CONTENT_TYPES as readonly string[]).includes(contentType)) {
    throw new VideoUploadError(PERSONA_PHOTO_CONTENT_TYPE_MESSAGE, 400, 'VIDEO_UPLOAD_INVALID_CONTENT_TYPE');
  }
  if (typeof sizeBytes !== 'number' || !Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw new VideoUploadError('sizeBytes must be a positive integer.', 400, 'VIDEO_UPLOAD_INVALID_SIZE');
  }
  if (sizeBytes > MAX_PERSONA_PHOTO_BYTES) throw personaPhotoTooLarge();
  return { contentType: contentType as PersonaPhotoContentType, sizeBytes };
}

function personaPhotoTooLarge(): VideoUploadError {
  return new VideoUploadError(PERSONA_PHOTO_TOO_LARGE_MESSAGE, 413, 'VIDEO_UPLOAD_TOO_LARGE');
}

export interface MintedVideoUpload {
  uploadId: string;
  signedUrl: string;
  token: string;
  storagePath: string;
  expiresAt: string;
  maxBytes: number;
}

export async function mintVideoUpload(
  store: VideoUploadStore,
  storage: VideoUploadStorage,
  userId: string,
  input: { contentType: SignedContentType; sizeBytes: number },
  now: Date,
  kind: SignedUploadKind = 'media',
): Promise<MintedVideoUpload> {
  try {
    await sweepExpiredVideoUploads(store, storage, now);
  } catch {
  }
  const id = randomUUID();
  const storagePath = `${userId}/${KIND_DIRECTORIES[kind]}/${id}.${EXTENSIONS[input.contentType]}`;
  const ttlMs = kind === 'persona_photo' ? PERSONA_PHOTO_UPLOAD_TTL_MS : VIDEO_UPLOAD_TTL_MS;
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
  await store.insertUpload({
    id,
    user_id: userId,
    storage_path: storagePath,
    declared_content_type: input.contentType,
    detected_content_type: null,
    size_bytes: input.sizeBytes,
    status: 'pending',
    expires_at: expiresAt,
    created_at: now.toISOString(),
    consumed_at: null,
  });
  let data: { signedUrl: string; token: string };
  try {
    data = await storage.createSignedUploadUrl(storagePath, input.contentType, ttlMs);
  } catch (error) {
    await store.deleteUpload(id);
    if (error instanceof VideoUploadError) throw error;
    throw new VideoUploadError('Could not create the signed upload URL.', 502, 'VIDEO_UPLOAD_SIGN_FAILED');
  }
  return {
    uploadId: id,
    signedUrl: data.signedUrl,
    token: data.token,
    storagePath,
    expiresAt,
    maxBytes: kind === 'persona_photo' ? MAX_PERSONA_PHOTO_BYTES : maxUploadBytes(input.contentType as UploadContentType),
  };
}

export async function loadOwnedUpload(
  store: VideoUploadStore,
  userId: string,
  uploadId: string,
  kind: SignedUploadKind | null = 'media',
): Promise<VideoUploadRow> {
  const row = await store.getUpload(uploadId);
  if (row === null || row.user_id !== userId || (kind !== null && signedUploadKindOf(row) !== kind)) {
    throw new VideoUploadError('Video upload not found.', 404, 'VIDEO_UPLOAD_NOT_FOUND');
  }
  return row;
}

async function discardObject(storage: VideoUploadStorage, path: string): Promise<void> {
  try {
    await storage.remove([path]);
  } catch {
  }
}

async function keepScheduledUpload(store: VideoUploadStore, id: string, slotAt: string, now: Date): Promise<void> {
  const base = Math.max(Date.parse(slotAt), now.getTime());
  const expiresAt = new Date(base + SCHEDULED_UPLOAD_EXPIRY_MS).toISOString();
  await store.updateUpload(id, 'ready', { expires_at: expiresAt });
}

export type UploadExpiryResult = 'removed' | 'kept' | 'failed';

async function expireListedUpload(
  store: VideoUploadStore,
  storage: VideoUploadStorage,
  row: Pick<VideoUploadRow, 'id' | 'storage_path'>,
  slotAt: string | undefined,
  now: Date,
): Promise<UploadExpiryResult> {
  if (slotAt !== undefined) {
    await keepScheduledUpload(store, row.id, slotAt, now);
    return 'kept';
  }
  try {
    const { error } = await storage.remove([row.storage_path]);
    if (error !== null) return 'failed';
    await store.deleteUpload(row.id);
    return 'removed';
  } catch {
    return 'failed';
  }
}

async function expireListedUploads(
  store: VideoUploadStore,
  storage: VideoUploadStorage,
  expired: ReadonlyArray<Pick<VideoUploadRow, 'id' | 'storage_path'>>,
  now: Date,
): Promise<UploadExpiryResult[]> {
  const liveSlotTimes = await store.listLiveSlotTimes(expired.map((row) => row.id));
  const results: UploadExpiryResult[] = [];
  for (const row of expired) {
    results.push(await expireListedUpload(store, storage, row, liveSlotTimes.get(row.id), now));
  }
  return results;
}

export async function sweepExpiredVideoUploads(
  store: VideoUploadStore,
  storage: VideoUploadStorage,
  now: Date,
  limit: number = VIDEO_UPLOAD_SWEEP_LIMIT,
): Promise<number> {
  const results = await expireListedUploads(store, storage, await store.listExpired(now, limit), now);
  return results.filter((result) => result === 'removed').length;
}

export async function expireVideoUpload(
  store: VideoUploadStore,
  storage: VideoUploadStorage,
  uploadId: string,
  now: Date,
): Promise<UploadExpiryResult | 'not_expired'> {
  const expired = await store.listExpired(now, 1, uploadId);
  if (expired.length === 0) return 'not_expired';
  const [result] = await expireListedUploads(store, storage, expired, now);
  return result;
}

export async function rejectIfExpired(storage: VideoUploadStorage, row: VideoUploadRow, now: Date): Promise<void> {
  if (Date.parse(row.expires_at) <= now.getTime()) {
    await discardObject(storage, row.storage_path);
    throw new VideoUploadError('This video upload has expired. Mint a new one.', 410, 'VIDEO_UPLOAD_EXPIRED');
  }
}

function checkPersonaPhoto(
  declaredType: string | null,
  stored: StoredUploadFacts,
): { ok: true; detectedType: SignedContentType } | { ok: false; error: VideoUploadError } {
  const refuse = (error: VideoUploadError) => ({ ok: false as const, error });
  if (stored.sizeBytes > MAX_PERSONA_PHOTO_BYTES) return refuse(personaPhotoTooLarge());
  const magic = detectMagicMimeType(stored.header);
  if (magic === null || !(PERSONA_PHOTO_CONTENT_TYPES as readonly string[]).includes(magic)) {
    return refuse(new VideoUploadError('The uploaded file is not a JPEG, PNG or WebP image.', 400, 'VIDEO_UPLOAD_CONTENT_UNRECOGNIZED'));
  }
  if (declaredType !== null && declaredType !== magic) {
    return refuse(new VideoUploadError('The uploaded image does not match the declared content type.', 400, 'VIDEO_UPLOAD_TYPE_MISMATCH'));
  }
  return { ok: true, detectedType: magic as PersonaPhotoContentType };
}

export function checkStoredUpload(
  declaredType: string | null,
  stored: StoredUploadFacts,
  kind: SignedUploadKind = 'media',
): { ok: true; detectedType: SignedContentType } | { ok: false; error: VideoUploadError } {
  const refuse = (error: VideoUploadError) => ({ ok: false as const, error });
  if (stored.sizeBytes === 0) {
    return refuse(new VideoUploadError('The uploaded video is empty.', 400, 'VIDEO_UPLOAD_FILE_EMPTY'));
  }
  if (kind === 'persona_photo') return checkPersonaPhoto(declaredType, stored);
  if (stored.sizeBytes > MAX_VIDEO_UPLOAD_BYTES) return refuse(tooLarge('video/mp4'));
  const magic = detectMagicMimeType(stored.header);
  const detected = (UPLOAD_CONTENT_TYPES as readonly (string | null)[]).includes(magic) ? (magic as UploadContentType) : null;
  if (detected === null) {
    return refuse(new VideoUploadError('The uploaded file is not an MP4 or MOV video, or a JPEG or PNG image.', 400, 'VIDEO_UPLOAD_CONTENT_UNRECOGNIZED'));
  }
  if (stored.sizeBytes > maxUploadBytes(detected)) return refuse(tooLarge(detected));
  if (declaredType !== null && declaredType !== detected) {
    return refuse(new VideoUploadError('The uploaded video content does not match the declared content type.', 400, 'VIDEO_UPLOAD_TYPE_MISMATCH'));
  }
  return { ok: true, detectedType: detected };
}

export async function readUploadFacts(blob: Blob): Promise<StoredUploadFacts> {
  return { sizeBytes: blob.size, header: Buffer.from(await blob.slice(0, UPLOAD_HEADER_BYTES).arrayBuffer()) };
}

function fileMissing(): VideoUploadError {
  return new VideoUploadError('No uploaded file was found for this upload. Upload the video first.', 400, 'VIDEO_UPLOAD_FILE_MISSING');
}

async function requireValidUpload(
  storage: VideoUploadStorage,
  row: VideoUploadRow,
  stored: StoredUploadFacts,
): Promise<SignedContentType> {
  const checked = checkStoredUpload(row.declared_content_type, stored, signedUploadKindOf(row));
  if (checked.ok) return checked.detectedType;
  await discardObject(storage, row.storage_path);
  throw checked.error;
}

export async function verifyStoredUpload(
  storage: VideoUploadStorage,
  row: VideoUploadRow,
): Promise<{ sizeBytes: number; detectedType: SignedContentType }> {
  const stored = await storage.inspect(row.storage_path);
  if (stored === null) throw fileMissing();
  return { sizeBytes: stored.sizeBytes, detectedType: await requireValidUpload(storage, row, stored) };
}

export interface CompletedVideoUpload {
  uploadId: string;
  status: 'ready';
  contentType: SignedContentType;
  sizeBytes: number;
}

export async function completeVideoUpload(
  store: VideoUploadStore,
  storage: VideoUploadStorage,
  userId: string,
  uploadId: string,
  now: Date,
): Promise<CompletedVideoUpload> {
  const row = await loadOwnedUpload(store, userId, uploadId, null);
  if (row.status === 'consumed') {
    throw new VideoUploadError('This video upload was already used to publish.', 409, 'VIDEO_UPLOAD_CONSUMED');
  }
  await rejectIfExpired(storage, row, now);
  if (row.status === 'ready') {
    return {
      uploadId: row.id,
      status: 'ready',
      contentType: (row.detected_content_type ?? row.declared_content_type ?? 'video/mp4') as SignedContentType,
      sizeBytes: row.size_bytes ?? 0,
    };
  }
  const { sizeBytes, detectedType } = await verifyStoredUpload(storage, row);
  const updated = await store.updateUpload(row.id, 'pending', {
    status: 'ready',
    detected_content_type: detectedType,
    size_bytes: sizeBytes,
  });
  if (!updated) {
    throw new VideoUploadError('This video upload changed while it was being verified. Retry.', 409, 'VIDEO_UPLOAD_CONFLICT');
  }
  return { uploadId: row.id, status: 'ready', contentType: detectedType, sizeBytes };
}

export interface ClaimedVideoUpload {
  row: VideoUploadRow;
  media: Blob;
  contentType: UploadContentType;
  release(): Promise<void>;
}

export function assertUploadFitsProviders(row: VideoUploadRow, providers: readonly string[]): void {
  if (!isImageUploadContentType(row.detected_content_type ?? row.declared_content_type)) return;
  const videoOnly = providers.filter((provider) => !isImageProvider(provider));
  if (videoOnly.length === 0) return;
  throw new VideoUploadError(
    `This upload is an image: ${videoOnly.join(', ')} publish${videoOnly.length === 1 ? 'es' : ''} video only. Images go to ${IMAGE_PROVIDERS.join(', ')}.`,
    400,
    'IMAGE_PROVIDER_UNSUPPORTED',
  );
}

export async function claimUploadForPublish(
  store: VideoUploadStore,
  storage: VideoUploadStorage,
  userId: string,
  uploadId: string,
  now: Date,
  providers: readonly string[],
): Promise<ClaimedVideoUpload> {
  const row = await loadOwnedUpload(store, userId, uploadId);
  if (row.status === 'consumed') {
    throw new VideoUploadError('This video upload was already used to publish.', 409, 'VIDEO_UPLOAD_CONSUMED');
  }
  await rejectIfExpired(storage, row, now);
  if (row.status === 'pending') {
    throw new VideoUploadError('This video upload is not completed yet. Complete it before publishing.', 409, 'VIDEO_UPLOAD_NOT_READY');
  }
  assertUploadFitsProviders(row, providers);
  const verified = await verifyStoredUpload(storage, row);
  const file = await storage.open(row.storage_path, maxUploadBytes(verified.detectedType as UploadContentType));
  if (file === null) throw fileMissing();
  let claimed = false;
  try {
    const contentType = (await requireValidUpload(storage, row, await readUploadFacts(file.blob))) as UploadContentType;
    const updated = await store.updateUpload(row.id, 'ready', {
      status: 'consumed',
      consumed_at: now.toISOString(),
    });
    if (!updated) {
      throw new VideoUploadError('This video upload was already used to publish.', 409, 'VIDEO_UPLOAD_CONSUMED');
    }
    claimed = true;
    return {
      row: { ...row, status: 'consumed', consumed_at: now.toISOString() },
      media: file.blob,
      contentType,
      release: file.release,
    };
  } finally {
    if (!claimed) await file.release();
  }
}

interface QueryError {
  message: string;
}

interface ExpiredUploadQuery {
  order: (column: string, options: { ascending: boolean }) => {
    limit: (count: number) => Promise<{
      data: Array<Pick<VideoUploadRow, 'id' | 'storage_path'>> | null;
      error: QueryError | null;
    }>;
  };
}

export function createSupabaseVideoUploadStore(): VideoUploadStore {
  const supabase = createSupabaseServiceClient();
  const table = () =>
    supabase.from('video_uploads' as never) as unknown as {
      insert: (values: Record<string, unknown>) => Promise<{ error: QueryError | null }>;
      select: (columns: string) => {
        eq: (column: string, value: string) => {
          maybeSingle: () => Promise<{ data: VideoUploadRow | null; error: QueryError | null }>;
        };
        lte: (column: string, value: string) => {
          in: (column: string, values: readonly string[]) => ExpiredUploadQuery & {
            eq: (column: string, value: string) => ExpiredUploadQuery;
          };
        };
      };
      update: (values: Record<string, unknown>) => {
        eq: (column: string, value: string) => {
          eq: (column: string, value: string) => {
            select: (columns: string) => Promise<{ data: unknown[] | null; error: QueryError | null }>;
          };
        };
      };
      delete: () => { eq: (column: string, value: string) => Promise<{ error: QueryError | null }> };
    };
  return {
    async insertUpload(row) {
      const { error } = await table().insert({ ...row });
      if (error !== null) throw new Error(`Failed to record the video upload: ${error.message}`);
      await syncMediaExpiry('video_upload', row.id, row.expires_at);
      return row;
    },
    async getUpload(id) {
      const { data, error } = await table().select('*').eq('id', id).maybeSingle();
      if (error !== null) throw new Error(`Failed to load the video upload: ${error.message}`);
      return data;
    },
    async updateUpload(id, expectedStatus, patch) {
      const { data, error } = await table()
        .update({ ...patch })
        .eq('id', id)
        .eq('status', expectedStatus)
        .select('id');
      if (error !== null) throw new Error(`Failed to update the video upload: ${error.message}`);
      const updated = data !== null && data.length > 0;
      if (updated && typeof patch.expires_at === 'string') await syncMediaExpiry('video_upload', id, patch.expires_at);
      return updated;
    },
    async deleteUpload(id) {
      const { error } = await table().delete().eq('id', id);
      if (error !== null) throw new Error(`Failed to remove the video upload: ${error.message}`);
    },
    async listLiveSlotTimes(uploadIds) {
      return listLiveUploadSlotTimes(supabase, uploadIds);
    },
    async listExpired(now, limit, onlyId) {
      const expired = table()
        .select('id, storage_path')
        .lte('expires_at', now.toISOString())
        .in('status', ['pending', 'ready']);
      const { data, error } = await (onlyId === undefined ? expired : expired.eq('id', onlyId))
        .order('expires_at', { ascending: true })
        .limit(limit);
      if (error !== null) throw new Error(`Failed to list expired video uploads: ${error.message}`);
      return data ?? [];
    },
  };
}
