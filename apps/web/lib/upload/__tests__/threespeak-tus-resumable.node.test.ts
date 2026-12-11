import { describe, it, expect } from 'vitest';
import { stepUpload } from '@/lib/upload/resumable/driver';
import { pendingAfterFailure, parseUploadState } from '@/lib/upload/resumable/hop';
import { createThreespeakResumableUpload, type ThreespeakUploadState } from '@/lib/upload/resumable/threespeak';
import { THREESPEAK_TUS_ENDPOINT } from '@/lib/threespeak';

const UPLOAD_URL = `${THREESPEAK_TUS_ENDPOINT}up-1`;
const VIDEO = Buffer.from('hello world');

type Call = { url: string; method: string; init: RequestInit };

function recordingFetch(handler: (call: Call) => Response): { fetchFn: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const call = { url: String(input), method: String(init.method ?? 'GET'), init };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { fetchFn, calls };
}

function created(): Response {
  return new Response(null, { status: 201, headers: { Location: UPLOAD_URL } });
}

function patched(offset: number): Response {
  return new Response(null, { status: 204, headers: { 'Upload-Offset': String(offset) } });
}

function upload(fetchFn: typeof fetch) {
  return createThreespeakResumableUpload({
    filename: 'clip.mp4',
    contentType: 'video/mp4',
    fetchFn,
    driver: { sleep: async () => undefined, now: () => Date.now() },
  });
}

function headersOf(call: Call): Headers {
  return new Headers(call.init.headers);
}

describe('3Speak tus upload across invocations', () => {
  it('creates the session, PATCHes the bytes and returns the stored file name', async () => {
    const { fetchFn, calls } = recordingFetch((call) =>
      call.method === 'POST' ? created() : patched(VIDEO.length),
    );

    const step = await stepUpload(upload(fetchFn), undefined, VIDEO);

    expect(step).toEqual({ done: true, result: { videoUrl: 'up-1' } });
    expect(calls.map((call) => call.method)).toEqual(['POST', 'PATCH']);
    expect(headersOf(calls[0]!).get('Tus-Resumable')).toBe('1.0.0');
    expect(headersOf(calls[0]!).get('Upload-Length')).toBe(String(VIDEO.length));
    expect(headersOf(calls[1]!).get('Upload-Offset')).toBe('0');
  });

  it('uploads a large file in 5MB chunks', async () => {
    const total = 12 * 1024 * 1024;
    let acknowledged = 0;
    const { fetchFn, calls } = recordingFetch((call) => {
      if (call.method === 'POST') return created();
      acknowledged = Math.min(total, Number(headersOf(call).get('Upload-Offset')) + 5 * 1024 * 1024);
      return patched(acknowledged);
    });

    const step = await stepUpload(upload(fetchFn), undefined, Buffer.alloc(total));

    expect(step.done).toBe(true);
    expect(calls.filter((call) => call.method === 'PATCH')).toHaveLength(3);
  });

  it('parks the upload with its offset when the invocation deadline ends the hop', async () => {
    const total = 12 * 1024 * 1024;
    const hop = new AbortController();
    let acknowledged = 0;
    const { fetchFn } = recordingFetch((call) => {
      if (call.method === 'POST') return created();
      acknowledged += 5 * 1024 * 1024;
      hop.abort();
      return patched(acknowledged);
    });

    const step = await stepUpload(upload(fetchFn), undefined, Buffer.alloc(total), hop.signal);

    expect(step.done).toBe(false);
    if (step.done) return;
    expect(step.state).toMatchObject({ kind: 'threespeak', v: 1, sessionUri: UPLOAD_URL, total, offset: 5 * 1024 * 1024 });
    expect(parseUploadState(step.state)).toEqual(step.state);
  });

  it('resumes at the server offset after an invocation ends, reading it with HEAD', async () => {
    const total = 12 * 1024 * 1024;
    const hopOne = new AbortController();
    let acknowledged = 0;
    const first = await stepUpload(
      upload(recordingFetch((call) => {
        if (call.method === 'POST') return created();
        acknowledged += 4 * 1024 * 1024;
        hopOne.abort();
        return patched(acknowledged);
      }).fetchFn),
      undefined,
      Buffer.alloc(total),
      hopOne.signal,
    );
    expect(first.done).toBe(false);
    if (first.done) return;
    const saved: ThreespeakUploadState = first.state;

    const hopTwo = recordingFetch((call) => {
      if (call.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Upload-Offset': String(acknowledged) } });
      acknowledged = Math.min(total, Number(headersOf(call).get('Upload-Offset')) + 4 * 1024 * 1024);
      return patched(acknowledged);
    });
    const second = await stepUpload(upload(hopTwo.fetchFn), saved, Buffer.alloc(total));

    const firstPatch = hopTwo.calls.find((call) => call.method === 'PATCH');
    expect(hopTwo.calls[0]?.method).toBe('HEAD');
    expect(headersOf(firstPatch!).get('Upload-Offset')).toBe(String(saved.offset));
    expect(saved.offset).toBeGreaterThan(0);
    expect(second.done).toBe(true);
  });

  it('keeps the saved offset in the failure it throws, so a retry resumes instead of restarting', async () => {
    let patches = 0;
    const { fetchFn } = recordingFetch((call) => {
      if (call.method === 'POST') return created();
      patches += 1;
      if (call.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Upload-Offset': '0' } });
      return patched(0);
    });

    const error = await stepUpload(upload(fetchFn), stateAt(VIDEO.length, 0), VIDEO).catch((thrown: unknown) => thrown);

    expect(patches).toBeGreaterThan(0);
    expect(pendingAfterFailure('alice', error)).toEqual({
      accountId: 'alice',
      state: stateAt(VIDEO.length, 0),
      reason: 'failed',
    });
  });

  it('restarts a session the server no longer knows', async () => {
    const { fetchFn, calls } = recordingFetch((call) => {
      if (call.method === 'POST') return created();
      if (call.method === 'HEAD') return new Response(null, { status: 404 });
      return patched(VIDEO.length);
    });

    const step = await stepUpload(upload(fetchFn), stateAt(VIDEO.length, 4), VIDEO);

    expect(step.done).toBe(true);
    expect(calls.map((call) => call.method)).toEqual(['HEAD', 'POST', 'PATCH']);
  });
});

function stateAt(total: number, offset: number): ThreespeakUploadState {
  return { kind: 'threespeak', v: 1, sessionUri: UPLOAD_URL, offset, total, restarts: 0 };
}
