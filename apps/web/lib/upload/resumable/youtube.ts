import { redactCredentialFragments } from '@/lib/scrub';
import type { YouTubeVideoMetadata } from '@/lib/youtube';
import { classifyHttpStatus, createResumableUpload, markFatal, type DriverOptions } from './driver';
import type { ChunkOutcome, ResumableProtocol, ResumableStateBase, ResumableUpload } from './types';
import { ResumableUploadError } from './upload-error';

const YOUTUBE_RESUMABLE_ENDPOINT =
  'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';
const YOUTUBE_CHUNK_BYTES = 8 * 1024 * 1024;
const REASON_MAX_CHARS = 200;

export interface YouTubeUploadState extends ResumableStateBase {
  kind: 'youtube';
  v: 1;
  sessionUri: string;
  offset: number;
  total: number;
}

export interface YouTubeUploadResult {
  id: string;
  url: string;
}

export interface YouTubeUploadContext {
  accessToken: () => Promise<string>;
  metadata: YouTubeVideoMetadata;
  contentType: string;
  publishAt?: string;
  fetchFn?: typeof fetch;
  chunkBytes?: number;
  driver?: DriverOptions;
}

export function youtubeInsertBody(metadata: YouTubeVideoMetadata, publishAt?: string): YouTubeVideoMetadata {
  if (publishAt === undefined || metadata.status.privacyStatus !== 'public') return metadata;
  return { ...metadata, status: { ...metadata.status, privacyStatus: 'private', publishAt } };
}

type Outcome = ChunkOutcome<YouTubeUploadState, YouTubeUploadResult>;

function fail(message: string, status: number | undefined, retryable: boolean): Error {
  return markFatal(new ResumableUploadError({ message, status, retryable }));
}

async function reasonOf(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as {
    error?: { message?: unknown; errors?: Array<{ reason?: unknown }> };
  } | null;
  const reason = body?.error?.errors?.[0]?.reason;
  const message = body?.error?.message;
  const parts = [typeof reason === 'string' ? reason : null, typeof message === 'string' ? message : null].filter(
    (part): part is string => part !== null && part !== '',
  );
  return redactCredentialFragments(parts.join(': ')).slice(0, REASON_MAX_CHARS);
}

async function rejection(response: Response, what: string, retryable: boolean): Promise<Error> {
  const reason = await reasonOf(response);
  const detail = reason === '' ? '' : ': ' + reason;
  return fail('YouTube ' + what + ' (HTTP ' + String(response.status) + detail + ')', response.status, retryable);
}

async function drain(response: Response): Promise<void> {
  if (response.body !== null) await response.body.cancel();
}

function rangeOffset(header: string | null): number {
  if (header === null) return 0;
  const match = /^bytes=0-(\d+)$/.exec(header.trim());
  return match === null ? 0 : Number(match[1]) + 1;
}

async function finished(response: Response): Promise<Outcome> {
  const body = (await response.json().catch(() => null)) as { id?: unknown } | null;
  const id = body?.id;
  if (typeof id !== 'string' || id === '') {
    throw fail('Failed to upload video - no video ID returned', response.status, false);
  }
  return { kind: 'done', result: { id, url: 'https://www.youtube.com/watch?v=' + id } };
}

async function outcomeOf(response: Response, state: YouTubeUploadState): Promise<Outcome> {
  if (response.status === 308) {
    await drain(response);
    const offset = Math.min(state.total, rangeOffset(response.headers.get('Range')));
    return { kind: 'progress', state: { ...state, offset }, sentBytes: offset - state.offset };
  }
  if (response.ok) return finished(response);
  const kind = classifyHttpStatus(response.status);
  if (kind === 'fatal') throw await rejection(response, 'upload rejected a chunk', false);
  await drain(response);
  return { kind, status: response.status };
}

function youtubeProtocol(context: YouTubeUploadContext): ResumableProtocol<YouTubeUploadState, YouTubeUploadResult> {
  const fetchFn = context.fetchFn ?? fetch;
  const chunkBytes = context.chunkBytes ?? YOUTUBE_CHUNK_BYTES;
  const bearer = async (): Promise<string> => 'Bearer ' + (await context.accessToken());
  return {
    async start(bytes, signal) {
      const response = await fetchFn(YOUTUBE_RESUMABLE_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: await bearer(),
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(bytes.length),
          'X-Upload-Content-Type': context.contentType,
        },
        body: JSON.stringify(youtubeInsertBody(context.metadata, context.publishAt)),
        signal,
      });
      if (!response.ok) {
        throw await rejection(response, 'upload session failed', classifyHttpStatus(response.status) === 'transient');
      }
      await drain(response);
      const location = response.headers.get('Location');
      if (location === null || !location.startsWith('https://')) {
        throw fail('YouTube upload session returned no location', 502, true);
      }
      return { kind: 'youtube', v: 1, sessionUri: location, offset: 0, total: bytes.length, restarts: 0 };
    },
    async verify(state, signal) {
      const response = await fetchFn(state.sessionUri, {
        method: 'PUT',
        headers: { Authorization: await bearer(), 'Content-Range': 'bytes */' + String(state.total) },
        redirect: 'manual',
        signal,
      });
      return outcomeOf(response, state);
    },
    async send(state, bytes, signal) {
      const end = Math.min(state.total, state.offset + chunkBytes);
      const range = 'bytes ' + String(state.offset) + '-' + String(end - 1) + '/' + String(state.total);
      const response = await fetchFn(state.sessionUri, {
        method: 'PUT',
        headers: { Authorization: await bearer(), 'Content-Type': context.contentType, 'Content-Range': range },
        body: bytes.subarray(state.offset, end) as Uint8Array<ArrayBuffer>,
        redirect: 'manual',
        signal,
      });
      return outcomeOf(response, state);
    },
    nextChunkBytes: (state) => Math.min(chunkBytes, state.total - state.offset),
    totalOf: (state) => state.total,
    fail: (failure) => new ResumableUploadError({ ...failure, message: 'YouTube upload failed: ' + failure.message }),
  };
}

export function createYouTubeResumableUpload(
  context: YouTubeUploadContext,
): ResumableUpload<YouTubeUploadState, YouTubeUploadResult> {
  return createResumableUpload(youtubeProtocol(context), context.driver);
}
