import { THREESPEAK_TUS_ENDPOINT, ThreespeakError } from '@/lib/threespeak';
import { classifyHttpStatus, createResumableUpload, markFatal, type DriverOptions } from './driver';
import type { ChunkOutcome, ResumableProtocol, ResumableStateBase, ResumableUpload } from './types';

const TUS_VERSION = '1.0.0';
const TUS_CHUNK_BYTES = 5 * 1024 * 1024;

export interface ThreespeakUploadState extends ResumableStateBase {
  kind: 'threespeak';
  v: 1;
  sessionUri: string;
  offset: number;
  total: number;
}

export interface ThreespeakUploadResult {
  videoUrl: string;
}

export interface ThreespeakUploadContext {
  filename: string;
  contentType: string;
  fetchFn?: typeof fetch;
  chunkBytes?: number;
  driver?: DriverOptions;
}

type Outcome = ChunkOutcome<ThreespeakUploadState, ThreespeakUploadResult>;

function fail(message: string, status: number | undefined): Error {
  return markFatal(
    new ThreespeakError('upload_failed', '3Speak ' + message, status === undefined ? {} : { status }),
  );
}

function tusMetadata(filename: string, contentType: string): string {
  const encode = (value: string): string => Buffer.from(value, 'utf8').toString('base64');
  return `filename ${encode(filename)},filetype ${encode(contentType)}`;
}

function absoluteLocation(location: string): string {
  if (location.startsWith('http')) return location;
  return THREESPEAK_TUS_ENDPOINT + location.replace(/^\//, '');
}

function uploadedVideoUrl(uploadUrl: string): string {
  return uploadUrl.startsWith(THREESPEAK_TUS_ENDPOINT)
    ? uploadUrl.slice(THREESPEAK_TUS_ENDPOINT.length)
    : uploadUrl;
}

function serverOffset(response: Response): number {
  const value = Number(response.headers.get('Upload-Offset'));
  if (!Number.isInteger(value) || value < 0) throw fail('upload returned no offset.', 502);
  return value;
}

function rejected(response: Response): Outcome {
  const kind = classifyHttpStatus(response.status);
  if (kind === 'fatal') throw fail(`upload failed (HTTP ${response.status}).`, response.status);
  return { kind, status: response.status };
}

async function drain(response: Response): Promise<void> {
  if (response.body !== null) await response.body.cancel();
}

function threespeakProtocol(
  context: ThreespeakUploadContext,
): ResumableProtocol<ThreespeakUploadState, ThreespeakUploadResult> {
  const fetchFn = context.fetchFn ?? fetch;
  const chunkBytes = context.chunkBytes ?? TUS_CHUNK_BYTES;
  return {
    async start(bytes, signal) {
      const response = await fetchFn(THREESPEAK_TUS_ENDPOINT, {
        method: 'POST',
        headers: {
          'Tus-Resumable': TUS_VERSION,
          'Upload-Length': String(bytes.length),
          'Upload-Metadata': tusMetadata(context.filename, context.contentType),
        },
        signal,
      });
      if (response.status !== 201) {
        await drain(response);
        throw fail(`upload creation failed (HTTP ${response.status}).`, response.status);
      }
      await drain(response);
      const location = response.headers.get('Location');
      if (location === null || location === '') throw fail('upload creation returned no location.', 502);
      return {
        kind: 'threespeak',
        v: 1,
        sessionUri: absoluteLocation(location),
        offset: 0,
        total: bytes.length,
        restarts: 0,
      };
    },
    async verify(state, signal) {
      const response = await fetchFn(state.sessionUri, {
        method: 'HEAD',
        headers: { 'Tus-Resumable': TUS_VERSION },
        signal,
      });
      if (!response.ok) return rejected(response);
      return {
        kind: 'progress',
        state: { ...state, offset: Math.min(serverOffset(response), state.total) },
        sentBytes: 0,
      };
    },
    async send(state, bytes, signal) {
      if (state.offset >= state.total) {
        return { kind: 'done', result: { videoUrl: uploadedVideoUrl(state.sessionUri) } };
      }
      const end = Math.min(state.total, state.offset + chunkBytes);
      const response = await fetchFn(state.sessionUri, {
        method: 'PATCH',
        headers: {
          'Tus-Resumable': TUS_VERSION,
          'Content-Type': 'application/offset+octet-stream',
          'Upload-Offset': String(state.offset),
        },
        body: bytes.subarray(state.offset, end) as Uint8Array<ArrayBuffer>,
        signal,
      });
      if (response.status !== 204) return rejected(response);
      const offset = Math.min(serverOffset(response), state.total);
      return { kind: 'progress', state: { ...state, offset }, sentBytes: offset - state.offset };
    },
    nextChunkBytes: (state) => Math.min(chunkBytes, state.total - state.offset),
    totalOf: (state) => state.total,
    fail: (failure) =>
      new ThreespeakError(
        'upload_failed',
        '3Speak upload failed: ' + failure.message,
        failure.status === undefined ? {} : { status: failure.status },
      ),
  };
}

export function createThreespeakResumableUpload(
  context: ThreespeakUploadContext,
): ResumableUpload<ThreespeakUploadState, ThreespeakUploadResult> {
  return createResumableUpload(threespeakProtocol(context), context.driver);
}
