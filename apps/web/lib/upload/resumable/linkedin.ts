import { LinkedInError } from '@/lib/errors';
import { finalizeLinkedInVideoUpload, initializeLinkedInVideoUpload } from '@/lib/linkedin';
import { classifyHttpStatus, createResumableUpload, markFatal, type DriverOptions } from './driver';
import type { ChunkOutcome, ResumableProtocol, ResumableStateBase, ResumableUpload } from './types';

const URL_EXPIRY_MARGIN_MS = 60_000;

export interface LinkedInPartState {
  url: string;
  first: number;
  last: number;
  etag: string | null;
}

export interface LinkedInUploadState extends ResumableStateBase {
  kind: 'linkedin';
  v: 1;
  video: string;
  uploadToken: string;
  total: number;
  expiresAt: number | null;
  parts: LinkedInPartState[];
}

export interface LinkedInUploadResult {
  video: string;
}

export interface LinkedInUploadContext {
  accessToken: string;
  ownerUrn: string;
  contentType: string;
  driver?: DriverOptions;
}

type Outcome = ChunkOutcome<LinkedInUploadState, LinkedInUploadResult>;

function fail(message: string, status: number | undefined): Error {
  return markFatal(new LinkedInError('LINKEDIN_UPLOAD_FAILED: ' + message, status ?? 502));
}

function statusOf(error: unknown): number | null {
  return error instanceof LinkedInError ? error.statusCode : null;
}

async function finalize(context: LinkedInUploadContext, state: LinkedInUploadState): Promise<Outcome> {
  const etags = state.parts.map((part) => part.etag).filter((etag): etag is string => etag !== null);
  try {
    await finalizeLinkedInVideoUpload(context.accessToken, state.video, state.uploadToken, etags);
  } catch (error) {
    const status = statusOf(error);
    if (status !== null && classifyHttpStatus(status) === 'transient') return { kind: 'transient', status };
    throw error instanceof Error ? markFatal(error) : error;
  }
  return { kind: 'done', result: { video: state.video } };
}

async function sendPart(
  context: LinkedInUploadContext,
  state: LinkedInUploadState,
  index: number,
  bytes: Uint8Array,
  signal: AbortSignal,
): Promise<Outcome> {
  const part = state.parts[index];
  const response = await fetch(part.url, {
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + context.accessToken, 'Content-Type': 'application/octet-stream' },
    body: bytes.subarray(part.first, part.last + 1) as Uint8Array<ArrayBuffer>,
    signal,
  });
  if (response.body !== null) await response.body.cancel();
  if (!response.ok) {
    const kind = classifyHttpStatus(response.status);
    if (kind === 'fatal') throw fail('part ' + String(index + 1) + ' rejected (HTTP ' + String(response.status) + ')', response.status);
    return { kind, status: response.status };
  }
  const etag = response.headers.get('etag');
  if (etag === null || etag === '') throw fail('part ' + String(index + 1) + ' returned no ETag', 502);
  const parts = state.parts.map((item, position) => (position === index ? { ...item, etag } : item));
  return { kind: 'progress', state: { ...state, parts }, sentBytes: part.last - part.first + 1 };
}

function linkedinProtocol(
  context: LinkedInUploadContext,
  now: () => number,
): ResumableProtocol<LinkedInUploadState, LinkedInUploadResult> {
  return {
    async start(bytes) {
      const upload = await initializeLinkedInVideoUpload(context.accessToken, context.ownerUrn, bytes.length, context.contentType);
      const parts = upload.uploadInstructions.map((instruction) => ({
        url: instruction.uploadUrl,
        first: instruction.firstByte,
        last: instruction.lastByte,
        etag: null,
      }));
      const covered = parts.every((part) => part.url.startsWith('https://') && part.last >= part.first && part.last < bytes.length);
      if (parts.length === 0 || !covered) throw fail('initializeUpload returned unusable part instructions', 502);
      const expiresAt = typeof upload.uploadUrlsExpireAt === 'number' ? upload.uploadUrlsExpireAt : null;
      return { kind: 'linkedin', v: 1, video: upload.video, uploadToken: upload.uploadToken, total: bytes.length, expiresAt, parts, restarts: 0 };
    },
    async verify(state) {
      if (state.expiresAt !== null && now() >= state.expiresAt - URL_EXPIRY_MARGIN_MS) return { kind: 'expired', status: 410 };
      return { kind: 'progress', state, sentBytes: 0 };
    },
    async send(state, bytes, signal) {
      const index = state.parts.findIndex((part) => part.etag === null);
      if (index === -1) return finalize(context, state);
      return sendPart(context, state, index, bytes, signal);
    },
    nextChunkBytes: (state) => {
      const part = state.parts.find((item) => item.etag === null);
      return part === undefined ? 0 : part.last - part.first + 1;
    },
    totalOf: (state) => state.total,
    fail: (failure) => new LinkedInError('LINKEDIN_UPLOAD_FAILED: ' + failure.message, failure.status ?? 503),
  };
}

export function createLinkedInResumableUpload(
  context: LinkedInUploadContext,
): ResumableUpload<LinkedInUploadState, LinkedInUploadResult> {
  return createResumableUpload(linkedinProtocol(context, context.driver?.now ?? Date.now), context.driver);
}
