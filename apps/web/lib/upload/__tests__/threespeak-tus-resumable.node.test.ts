import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { stepUpload } from '@/lib/upload/resumable/driver';
import { pendingAfterFailure, parseUploadState } from '@/lib/upload/resumable/hop';
import { createThreespeakResumableUpload, type ThreespeakUploadState } from '@/lib/upload/resumable/threespeak';
import { ThreespeakError } from '@/lib/threespeak';

const EMBED_BASE = 'https://embed.test';
const TOKEN_URL = `${EMBED_BASE}/uploads/token`;
const UPLOAD_URL = `${EMBED_BASE}/uploads`;
const SESSION_URL = `${UPLOAD_URL}/up-1`;
const PERMLINK = 'abc12345';
const EMBED_URL = `https://play.3speak.tv/embed?v=alice/${PERMLINK}`;
const UPLOAD_TOKEN = 'upload-token-1';
const VIDEO = new Blob(['hello world']);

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

function tokenCreated(uploadUrl: string = UPLOAD_URL): Response {
  return new Response(
    JSON.stringify({
      success: true,
      token: UPLOAD_TOKEN,
      upload_url: uploadUrl,
      permlink: PERMLINK,
      embed_url: EMBED_URL,
    }),
    { status: 201, headers: { 'content-type': 'application/json' } },
  );
}

function created(): Response {
  return new Response(null, { status: 201, headers: { Location: SESSION_URL } });
}

function patched(offset: number): Response {
  return new Response(null, { status: 204, headers: { 'Upload-Offset': String(offset) } });
}

function upload(fetchFn: typeof fetch) {
  return createThreespeakResumableUpload({
    owner: 'alice',
    filename: 'clip.mp4',
    contentType: 'video/mp4',
    fetchFn,
    driver: { sleep: async () => undefined, now: () => Date.now() },
  });
}

function headersOf(call: Call): Headers {
  return new Headers(call.init.headers);
}

function callAt(calls: Call[], index: number): Call {
  const call = calls[index];
  if (call === undefined) throw new Error(`missing call ${index}`);
  return call;
}

function found(call: Call | undefined): Call {
  if (call === undefined) throw new Error('missing expected call');
  return call;
}

function stateAt(total: number, offset: number): ThreespeakUploadState {
  return {
    kind: 'threespeak',
    v: 1,
    sessionUri: SESSION_URL,
    token: UPLOAD_TOKEN,
    permlink: PERMLINK,
    embedUrl: EMBED_URL,
    offset,
    total,
    restarts: 0,
  };
}

describe('3Speak cover upload across invocations', () => {
  beforeEach(() => {
    vi.stubEnv('THREESPEAK_EMBED_API_KEY', 'sk_test-key');
    vi.stubEnv('THREESPEAK_EMBED_API_URL', EMBED_BASE);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('mints an upload token, creates the session, PATCHes the bytes and returns the embed asset', async () => {
    const { fetchFn, calls } = recordingFetch((call) => {
      if (call.url === TOKEN_URL) return tokenCreated();
      if (call.method === 'POST') return created();
      return patched(VIDEO.size);
    });

    const step = await stepUpload(upload(fetchFn), undefined, VIDEO);

    expect(step).toEqual({ done: true, result: { permlink: PERMLINK, embedUrl: EMBED_URL, state: stateAt(VIDEO.size, VIDEO.size) } });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `POST ${TOKEN_URL}`,
      `POST ${UPLOAD_URL}`,
      `PATCH ${SESSION_URL}`,
    ]);
    expect(headersOf(callAt(calls, 0)).get('X-API-Key')).toBe('sk_test-key');
    expect(JSON.parse(String(callAt(calls, 0).init.body))).toEqual({
      owner: 'alice',
      frontend_app: 'post-engineer',
      short: false,
    });
    expect(headersOf(callAt(calls, 1)).get('Authorization')).toBe(`Bearer ${UPLOAD_TOKEN}`);
    expect(headersOf(callAt(calls, 1)).get('Tus-Resumable')).toBe('1.0.0');
    expect(headersOf(callAt(calls, 1)).get('Upload-Length')).toBe(String(VIDEO.size));
    expect(headersOf(callAt(calls, 2)).get('Authorization')).toBe(`Bearer ${UPLOAD_TOKEN}`);
    expect(headersOf(callAt(calls, 2)).get('Upload-Offset')).toBe('0');
  });

  it('resolves a relative upload location against the token upload URL', async () => {
    const { fetchFn } = recordingFetch((call) => {
      if (call.url === TOKEN_URL) return tokenCreated();
      if (call.method === 'POST') return new Response(null, { status: 201, headers: { Location: '/uploads/up-9' } });
      if (call.method === 'PATCH') {
        expect(call.url).toBe(`${UPLOAD_URL}/up-9`);
        return patched(VIDEO.size);
      }
      return new Response(null, { status: 404 });
    });

    const step = await stepUpload(upload(fetchFn), undefined, VIDEO);

    expect(step).toEqual({
      done: true,
      result: {
        permlink: PERMLINK,
        embedUrl: EMBED_URL,
        state: { ...stateAt(VIDEO.size, VIDEO.size), sessionUri: `${UPLOAD_URL}/up-9` },
      },
    });
  });

  it.each([
    ['another host', 'https://files.example/uploads'],
    ['a host that only starts like the service', 'https://embed2.3speak.tv.example/uploads'],
    ['a host that only ends like the service', 'https://not3speak.tv/uploads'],
    ['plain http', 'http://embed.test/uploads'],
    ['another port', 'https://embed.test:8443/uploads'],
    ['credentials in the address', 'https://user:pass@embed.test/uploads'],
    ['text that is not an address', 'uploads'],
  ])('refuses an upload address with %s and sends nothing to it', async (_name, uploadUrl) => {
    const { fetchFn, calls } = recordingFetch(() => tokenCreated(uploadUrl));

    const error = await stepUpload(upload(fetchFn), undefined, VIDEO).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(ThreespeakError);
    expect(error).toMatchObject({ code: 'upload_failed', status: 502, message: '3Speak returned an upload address outside its service.' });
    expect(calls.map((call) => call.url)).toEqual([TOKEN_URL]);
  });

  it('refuses a session address on another host', async () => {
    const { fetchFn, calls } = recordingFetch((call) => {
      if (call.url === TOKEN_URL) return tokenCreated();
      return new Response(null, { status: 201, headers: { Location: 'https://files.example/uploads/up-1' } });
    });

    const error = await stepUpload(upload(fetchFn), undefined, VIDEO).catch((thrown: unknown) => thrown);

    expect(error).toMatchObject({ message: '3Speak returned an upload address outside its service.' });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([`POST ${TOKEN_URL}`, `POST ${UPLOAD_URL}`]);
  });

  it('uploads over https when the service writes its own session address with http', async () => {
    const { fetchFn, calls } = recordingFetch((call) => {
      if (call.url === TOKEN_URL) return tokenCreated();
      if (call.method === 'POST') return new Response(null, { status: 201, headers: { Location: 'http://embed.test/uploads/up-1' } });
      return patched(VIDEO.size);
    });

    const step = await stepUpload(upload(fetchFn), undefined, VIDEO);

    expect(step.done).toBe(true);
    expect(callAt(calls, 2).url).toBe(SESSION_URL);
  });

  it('accepts an upload host of the 3Speak domain that is not the configured one', async () => {
    const uploadUrl = 'https://uploads.3speak.tv/files';
    const { fetchFn, calls } = recordingFetch((call) => {
      if (call.url === TOKEN_URL) return tokenCreated(uploadUrl);
      if (call.method === 'POST') return new Response(null, { status: 201, headers: { Location: `${uploadUrl}/up-1` } });
      return patched(VIDEO.size);
    });

    const step = await stepUpload(upload(fetchFn), undefined, VIDEO);

    expect(step.done).toBe(true);
    expect(callAt(calls, 2).url).toBe(`${uploadUrl}/up-1`);
  });

  it('refuses to resume a saved session on another host', async () => {
    const { fetchFn, calls } = recordingFetch(() => patched(VIDEO.size));
    const saved = { ...stateAt(VIDEO.size, 0), sessionUri: 'https://files.example/uploads/up-1' };

    const error = await stepUpload(upload(fetchFn), saved, VIDEO).catch((thrown: unknown) => thrown);

    expect(error).toMatchObject({ message: '3Speak returned an upload address outside its service.' });
    expect(calls).toEqual([]);
  });

  it('never follows a redirect with the upload token', async () => {
    const { fetchFn, calls } = recordingFetch((call) => {
      if (call.url === TOKEN_URL) return tokenCreated();
      if (call.method === 'POST') return created();
      if (call.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Upload-Offset': '0' } });
      return patched(VIDEO.size);
    });

    await stepUpload(upload(fetchFn), undefined, VIDEO);
    await stepUpload(upload(fetchFn), stateAt(VIDEO.size, 0), VIDEO);

    const withToken = calls.filter((call) => headersOf(call).has('Authorization'));
    expect(withToken.map((call) => call.method)).toEqual(['POST', 'PATCH', 'HEAD', 'PATCH']);
    expect(withToken.every((call) => call.init.redirect === 'manual')).toBe(true);
  });

  it('uploads a large file in 5MB chunks', async () => {
    const total = 12 * 1024 * 1024;
    let acknowledged = 0;
    const { fetchFn, calls } = recordingFetch((call) => {
      if (call.url === TOKEN_URL) return tokenCreated();
      if (call.method === 'POST') return created();
      acknowledged = Math.min(total, Number(headersOf(call).get('Upload-Offset')) + 5 * 1024 * 1024);
      return patched(acknowledged);
    });

    const step = await stepUpload(upload(fetchFn), undefined, new Blob([Buffer.alloc(total)]));

    expect(step.done).toBe(true);
    expect(calls.filter((call) => call.method === 'PATCH')).toHaveLength(3);
  });

  it('parks the upload with its offset and embed state when the invocation deadline ends the hop', async () => {
    const total = 12 * 1024 * 1024;
    const hop = new AbortController();
    let acknowledged = 0;
    const { fetchFn } = recordingFetch((call) => {
      if (call.url === TOKEN_URL) return tokenCreated();
      if (call.method === 'POST') return created();
      acknowledged += 5 * 1024 * 1024;
      hop.abort();
      return patched(acknowledged);
    });

    const step = await stepUpload(upload(fetchFn), undefined, new Blob([Buffer.alloc(total)]), hop.signal);

    expect(step.done).toBe(false);
    if (step.done) return;
    expect(step.state).toMatchObject({
      kind: 'threespeak',
      v: 1,
      sessionUri: SESSION_URL,
      token: UPLOAD_TOKEN,
      permlink: PERMLINK,
      embedUrl: EMBED_URL,
      total,
      offset: 5 * 1024 * 1024,
    });
    expect(parseUploadState(step.state)).toEqual(step.state);
  });

  it('resumes at the server offset after an invocation ends without minting a new token', async () => {
    const total = 12 * 1024 * 1024;
    const hopOne = new AbortController();
    let acknowledged = 0;
    const first = await stepUpload(
      upload(recordingFetch((call) => {
        if (call.url === TOKEN_URL) return tokenCreated();
        if (call.method === 'POST') return created();
        acknowledged += 4 * 1024 * 1024;
        hopOne.abort();
        return patched(acknowledged);
      }).fetchFn),
      undefined,
      new Blob([Buffer.alloc(total)]),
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
    const second = await stepUpload(upload(hopTwo.fetchFn), saved, new Blob([Buffer.alloc(total)]));

    const firstHead = hopTwo.calls.find((call) => call.method === 'HEAD');
    const firstPatch = hopTwo.calls.find((call) => call.method === 'PATCH');
    expect(hopTwo.calls[0]?.method).toBe('HEAD');
    expect(hopTwo.calls.some((call) => call.url === TOKEN_URL)).toBe(false);
    expect(headersOf(found(firstHead)).get('Authorization')).toBe(`Bearer ${UPLOAD_TOKEN}`);
    expect(headersOf(found(firstPatch)).get('Upload-Offset')).toBe(String(saved.offset));
    expect(saved.offset).toBeGreaterThan(0);
    expect(second.done).toBe(true);
  });

  it('keeps the saved offset in the failure it throws, so a retry resumes instead of restarting', async () => {
    let patches = 0;
    const { fetchFn } = recordingFetch((call) => {
      patches += 1;
      if (call.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Upload-Offset': '0' } });
      return patched(0);
    });

    const error = await stepUpload(upload(fetchFn), stateAt(VIDEO.size, 0), VIDEO).catch((thrown: unknown) => thrown);

    expect(patches).toBeGreaterThan(0);
    expect(pendingAfterFailure('alice', error)).toEqual({
      accountId: 'alice',
      state: stateAt(VIDEO.size, 0),
      reason: 'failed',
    });
  });

  it('restarts a session the server no longer knows by minting a new token and session', async () => {
    const { fetchFn, calls } = recordingFetch((call) => {
      if (call.url === TOKEN_URL) return tokenCreated();
      if (call.method === 'POST') return created();
      if (call.method === 'HEAD') return new Response(null, { status: 404 });
      return patched(VIDEO.size);
    });

    const step = await stepUpload(upload(fetchFn), stateAt(VIDEO.size, 4), VIDEO);

    expect(step).toEqual({
      done: true,
      result: {
        permlink: PERMLINK,
        embedUrl: EMBED_URL,
        state: { ...stateAt(VIDEO.size, VIDEO.size), restarts: 1 },
      },
    });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `HEAD ${SESSION_URL}`,
      `POST ${TOKEN_URL}`,
      `POST ${UPLOAD_URL}`,
      `PATCH ${SESSION_URL}`,
    ]);
  });

  it('completes from a saved finished state without touching the upload session', async () => {
    const { fetchFn, calls } = recordingFetch(() => new Response(null, { status: 404 }));
    const finished = stateAt(VIDEO.size, VIDEO.size);

    const step = await stepUpload(upload(fetchFn), finished, VIDEO);

    expect(step).toEqual({
      done: true,
      result: { permlink: PERMLINK, embedUrl: EMBED_URL, state: finished },
    });
    expect(calls).toEqual([]);
  });

  it('surfaces a daily-limit refusal from token minting with status 429', async () => {
    const { fetchFn } = recordingFetch((call) => {
      expect(call.url).toBe(TOKEN_URL);
      return new Response(
        JSON.stringify({
          error: 'Daily video upload limit reached',
          code: 'daily_upload_limit',
          message: 'Warm-up accounts can upload 1 video per 24 hours.',
        }),
        { status: 429, headers: { 'content-type': 'application/json' } },
      );
    });

    const error = await stepUpload(upload(fetchFn), undefined, VIDEO).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(ThreespeakError);
    expect(error).toMatchObject({
      code: 'upload_failed',
      status: 429,
      message: '3Speak upload token failed (HTTP 429).',
    });
  });

  it('keeps the embed error body as detail when token minting fails', async () => {
    const { fetchFn } = recordingFetch((call) => {
      expect(call.url).toBe(TOKEN_URL);
      return new Response('embed storage exploded', { status: 503 });
    });

    const error = await stepUpload(upload(fetchFn), undefined, VIDEO).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(ThreespeakError);
    expect(error).toMatchObject({
      code: 'upload_failed',
      status: 503,
      detail: expect.stringContaining('embed storage exploded'),
    });
  });

  it('rejects a legacy saved state without the embed token fields', () => {
    expect(parseUploadState({
      kind: 'threespeak',
      v: 1,
      sessionUri: SESSION_URL,
      offset: 0,
      total: VIDEO.size,
      restarts: 0,
    })).toBeNull();
    expect(parseUploadState(stateAt(VIDEO.size, 0))).toEqual(stateAt(VIDEO.size, 0));
  });
});
