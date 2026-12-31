import { createThreespeakUploadToken, ThreespeakError } from '@/lib/threespeak';
import { trustedThreespeakUploadUrl } from '@/lib/threespeak-embed';
import { classifyHttpStatus, createResumableUpload, markFatal, type DriverOptions } from './driver';
import type { ChunkOutcome, ResumableProtocol, ResumableStateBase, ResumableUpload } from './types';

const TUS_VERSION = '1.0.0';
const TUS_CHUNK_BYTES = 5 * 1024 * 1024;

export interface ThreespeakUploadState extends ResumableStateBase {
  kind: 'threespeak';
  v: 1;
  sessionUri: string;
  token: string;
  permlink: string;
  embedUrl: string;
  offset: number;
  total: number;
}

export interface ThreespeakUploadResult {
  permlink: string;
  embedUrl: string;
  state: ThreespeakUploadState;
}

export interface ThreespeakUploadContext {
  owner: string;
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

function trustedUploadUrl(value: string, base?: string): string {
  try {
    return trustedThreespeakUploadUrl(value, base);
  } catch (error) {
    throw error instanceof Error ? markFatal(error) : error;
  }
}

function sessionLocation(uploadUrl: string, location: string): string {
  const base = uploadUrl.endsWith('/') ? uploadUrl : `${uploadUrl}/`;
  return trustedUploadUrl(location.replace(/^http:\/\//i, 'https://'), base);
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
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
      const minted = await createThreespeakUploadToken(context.owner, { fetchFn, callSignal: signal });
      const uploadUrl = trustedUploadUrl(minted.uploadUrl);
      const response = await fetchFn(uploadUrl, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Tus-Resumable': TUS_VERSION,
          'Upload-Length': String(bytes.size),
          'Upload-Metadata': tusMetadata(context.filename, context.contentType),
          ...bearer(minted.token),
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
        sessionUri: sessionLocation(uploadUrl, location),
        token: minted.token,
        permlink: minted.permlink,
        embedUrl: minted.embedUrl,
        offset: 0,
        total: bytes.size,
        restarts: 0,
      };
    },
    async verify(state, signal) {
      if (state.offset >= state.total) {
        return { kind: 'done', result: { permlink: state.permlink, embedUrl: state.embedUrl, state } };
      }
      const response = await fetchFn(trustedUploadUrl(state.sessionUri), {
        method: 'HEAD',
        redirect: 'manual',
        headers: { 'Tus-Resumable': TUS_VERSION, ...bearer(state.token) },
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
        return { kind: 'done', result: { permlink: state.permlink, embedUrl: state.embedUrl, state } };
      }
      const end = Math.min(state.total, state.offset + chunkBytes);
      const response = await fetchFn(trustedUploadUrl(state.sessionUri), {
        method: 'PATCH',
        redirect: 'manual',
        headers: {
          'Tus-Resumable': TUS_VERSION,
          'Content-Type': 'application/offset+octet-stream',
          'Upload-Offset': String(state.offset),
          ...bearer(state.token),
        },
        body: bytes.slice(state.offset, end),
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
