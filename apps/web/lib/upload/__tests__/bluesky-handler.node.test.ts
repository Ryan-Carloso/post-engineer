import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/account-needs-reconnect', () => ({ markAccountNeedsReconnect: vi.fn(async () => undefined) }));

vi.mock('@/lib/account-break-reason', () => ({
  clearEmailNotVerified: vi.fn(async () => undefined),
  recordAccountBreakReason: vi.fn(async () => undefined),
}));

vi.mock('@/lib/social-accounts', () => ({
  getSocialAccountTokens: vi.fn(),
  touchSocialAccount: vi.fn(),
}));

const mockBlueskyLogin = vi.hoisted(() => vi.fn());

vi.mock('@atproto/api', () => ({
  AtpAgent: class {
    login = mockBlueskyLogin;
  },
}));

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })),
}));

vi.mock('@/lib/bluesky', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/bluesky')>();
  return {
    ...actual,
    validateVideoForBluesky: vi.fn(actual.validateVideoForBluesky),
    truncateBlueskyCaption: vi.fn(actual.truncateBlueskyCaption),
  };
});

import { clearEmailNotVerified, recordAccountBreakReason } from '@/lib/account-break-reason';
import { trackApiEvent } from '@/lib/analytics';
import { BlueskyError } from '@/lib/bluesky';
import { handleBlueskyUpload } from '@/lib/upload/bluesky-handler';
import { getSocialAccountTokens, touchSocialAccount } from '@/lib/social-accounts';
import { markAccountNeedsReconnect } from '@/lib/account-needs-reconnect';

const USER_ID = 'user-uuid-1';
const DID = 'did:plc:abc';
const PDS_HOST = 'pds.example.host.bsky.network';
const DID_DOC = {
  service: [
    {
      id: '#atproto_pds',
      type: 'AtprotoPersonalDataServer',
      serviceEndpoint: `https://${PDS_HOST}`,
    },
  ],
};

type SavedCall = { url: string; method?: string; headers?: HeadersInit; body?: unknown };
const savedCalls: SavedCall[] = [];

function makeFile(sizeBytes: number, type = 'video/mp4'): File {
  return new File([new Uint8Array(sizeBytes)], 'clip.mp4', { type });
}

function formData(overrides: Record<string, string | File | string[] | File[]> = {}): FormData {
  const fd = new FormData();
  const merged: Record<string, unknown> = {
    video: makeFile(1000),
    caption: 'meu vídeo',
    did: DID,
    ...overrides,
  };
  for (const [key, value] of Object.entries(merged)) {
    if (Array.isArray(value)) {
      for (const item of value) fd.append(key, item);
    } else {
      fd.append(key, value as string | Blob);
    }
  }
  return fd;
}

function mockSession(overrides: Record<string, unknown> = {}) {
  mockBlueskyLogin.mockResolvedValue({
    success: true,
    data: {
      did: DID,
      handle: 'eu.bsky.social',
      accessJwt: 'jwt-1',
      emailConfirmed: true,
      didDoc: DID_DOC,
      ...overrides,
    },
  });
}

function responseFor(url: string): Response {
  if (url.includes('getServiceAuth')) {
    return new Response(JSON.stringify({ token: 'service-token-1' }), { status: 200 });
  }
  if (url.includes('uploadVideo')) {
    return new Response(JSON.stringify({ jobId: 'job-1' }), { status: 200 });
  }
  if (url.includes('getJobStatus')) {
    return new Response(
      JSON.stringify({ jobStatus: { jobId: 'job-1', state: 'JOB_STATE_COMPLETED', blob: { $link: 'bafk-video' } } }),
      { status: 200 },
    );
  }
  if (url.includes('uploadBlob')) {
    return new Response(JSON.stringify({ blob: { $type: 'blob', ref: { $link: 'bafk-image' }, mimeType: 'image/png', size: 9 } }), { status: 200 });
  }
  if (url.includes('createRecord')) {
    return new Response(JSON.stringify({ uri: `at://${DID}/app.bsky.feed.post/post-1`, cid: 'bafyreipostcid' }), { status: 200 });
  }
  return new Response('{}', { status: 404 });
}

function mockHappyFetch() {
  mockSession();
  mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    savedCalls.push({ url, method: init?.method, headers: init?.headers, body: init?.body });
    return responseFor(url);
  });
}

describe('handleBlueskyUpload', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    savedCalls.length = 0;
    mockFetch.mockReset();
    vi.mocked(getSocialAccountTokens).mockResolvedValue({
      tokens: { access_token: 'app-pass-1', handle: 'eu.bsky.social', did: DID },
      account: {} as never,
    });
  });

  it('returns 400 without did', async () => {
    const res = await handleBlueskyUpload(formData({ did: [] }), USER_ID);
    expect(res.success).toBe(false);
  });

  it('returns 400 without caption', async () => {
    const res = await handleBlueskyUpload(formData({ caption: '' }), USER_ID);
    expect(res.success).toBe(false);
  });

  it('rejects an oversize file from its size without copying it', async () => {
    const file = makeFile(10);
    Object.defineProperty(file, 'size', { value: 100_000_001 });
    const arrayBuffer = vi.spyOn(file, 'arrayBuffer');
    const res = await handleBlueskyUpload(formData({ video: file }), USER_ID);
    expect(res.success).toBe(false);
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it('rejects videos above 100MB before touching any network', async () => {
    mockHappyFetch();
    const res = await handleBlueskyUpload(formData({ video: makeFile(100_000_001) }), USER_ID);
    expect(res.success).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('publishes multiple images as one post with an images embed', async () => {
    mockHappyFetch();
    const png = (name: string): File =>
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])], name, { type: 'image/png' });
    const res = await handleBlueskyUpload(formData({ video: [png('a.png'), png('b.png')] }), USER_ID);
    expect(res.success).toBe(true);
    expect(savedCalls.filter((call) => call.url.includes('uploadBlob'))).toHaveLength(2);
    const posted = savedCalls.find((call) => call.url.includes('createRecord'));
    const body = JSON.parse(String(posted!.body)) as {
      record: { embed: { $type: string; images: unknown[] } };
    };
    expect(body.record.embed.$type).toBe('app.bsky.embed.images');
    expect(body.record.embed.images).toHaveLength(2);
  });

  it('truncates a carousel to the bluesky cap of four images', async () => {
    mockHappyFetch();
    const png = (name: string): File =>
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])], name, { type: 'image/png' });
    const files = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png'].map(png);
    const res = await handleBlueskyUpload(formData({ video: files }), USER_ID);
    expect(res.success).toBe(true);
    expect(savedCalls.filter((call) => call.url.includes('uploadBlob'))).toHaveLength(4);
    const posted = savedCalls.find((call) => call.url.includes('createRecord'));
    const body = JSON.parse(String(posted!.body)) as {
      record: { embed: { images: unknown[] } };
    };
    expect(body.record.embed.images).toHaveLength(4);
  });

  it('publishes: fetches owner tokens, uploads video, waits for processing and posts', async () => {
    mockHappyFetch();
    const res = await handleBlueskyUpload(formData(), USER_ID);

    expect(res.success).toBe(true);
    expect(getSocialAccountTokens).toHaveBeenCalledWith(expect.anything(), USER_ID, 'bluesky', DID);
    expect(touchSocialAccount).toHaveBeenCalledWith(expect.anything(), USER_ID, 'bluesky', DID);

    const body = (res as { results?: Array<{ success: boolean; postId?: string; error?: string }> }).results ?? [];
    expect(body[0]?.error ?? '(none)', 'first result should not fail').toBe('(none)');
    expect(body[0]?.success).toBe(true);
    expect(body[0]?.postId).toBe(`at://${DID}/app.bsky.feed.post/post-1`);

    const auth = savedCalls.find((call) => call.url.includes('getServiceAuth'));
    expect(auth).toBeDefined();
    const authUrl = new URL(auth!.url);
    expect(authUrl.searchParams.get('aud')).toBe(`did:web:${PDS_HOST}`);
    expect(authUrl.searchParams.get('lxm')).toBe('com.atproto.repo.uploadBlob');

    const posted = savedCalls.find((call) => call.url.includes('createRecord'));
    expect(posted).toBeDefined();
    expect(posted!.url).toBe('https://bsky.social/xrpc/com.atproto.repo.createRecord');
    expect(posted!.url.includes('repo=')).toBe(false);
    expect(posted!.url.includes('collection=')).toBe(false);
    const recordBody = JSON.parse(String(posted!.body)) as {
      repo: string;
      collection: string;
      record: { $type: string; text: string; createdAt: string; langs: string[]; embed: { video: unknown } };
    };
    expect(recordBody).toEqual({
      repo: DID,
      collection: 'app.bsky.feed.post',
      record: {
        $type: 'app.bsky.feed.post',
        text: 'meu vídeo',
        createdAt: recordBody.record.createdAt,
        langs: ['pt'],
        embed: { $type: 'app.bsky.embed.video', video: { $link: 'bafk-video' } },
      },
    });
    const headers = posted!.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers.Authorization).toBe('Bearer jwt-1');
  });

  it('sends emoji and ZWJ captions intact instead of slicing UTF-16 code units', async () => {
    mockHappyFetch();
    const caption = '👍👍 👨‍👩‍👧‍👦';
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], 'photo.png', { type: 'image/png' });
    const res = await handleBlueskyUpload(formData({ video: png, caption }), USER_ID);
    expect(res.success).toBe(true);
    const posted = savedCalls.find((call) => call.url.includes('createRecord'));
    const recordBody = JSON.parse(String(posted!.body)) as { record: { text: string } };
    expect(recordBody.record.text).toBe(caption);
  });

  it('fails with publish_unknown when createRecord returns no uri or cid', async () => {
    mockSession();
    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('createRecord')) {
        return new Response(JSON.stringify({ uri: `at://${DID}/app.bsky.feed.post/post-1` }), { status: 200 });
      }
      return responseFor(url);
    });
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], 'photo.png', { type: 'image/png' });
    const res = await handleBlueskyUpload(formData({ video: png }), USER_ID);
    expect(res.results[0]).toMatchObject({
      success: false,
      accountId: DID,
      errorCode: 'publish_unknown',
      error: expect.stringContaining('uri or cid'),
    });
  });

  it('publishes an image: one uploadBlob call and an images embed, no video service', async () => {
    mockHappyFetch();
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], 'photo.png', { type: 'image/png' });
    const res = await handleBlueskyUpload(formData({ video: png }), USER_ID);

    expect(res.success).toBe(true);
    const upload = savedCalls.find((call) => call.url.includes('uploadBlob'));
    expect(upload?.url).toBe('https://bsky.social/xrpc/com.atproto.repo.uploadBlob');
    expect((upload?.headers as Record<string, string>)['Content-Type']).toBe('image/png');
    expect(savedCalls.some((call) => call.url.includes('uploadVideo') || call.url.includes('getServiceAuth'))).toBe(false);
    const posted = savedCalls.find((call) => call.url.includes('createRecord'));
    const record = (JSON.parse(String(posted!.body)) as { record: { embed: unknown } }).record;
    expect(record.embed).toEqual({
      $type: 'app.bsky.embed.images',
      images: [{ alt: '', image: { $type: 'blob', ref: { $link: 'bafk-image' }, mimeType: 'image/png', size: 9 } }],
    });
  });

  it('rejects an image over 1 MB before touching any network', async () => {
    mockHappyFetch();
    const big = new Uint8Array(1_000_001);
    big.set([0xff, 0xd8, 0xff]);
    const res = await handleBlueskyUpload(formData({ video: new File([big], 'big.jpg', { type: 'image/jpeg' }) }), USER_ID);
    expect(res.success).toBe(false);
    expect(res.results[0].error).toContain('Bluesky 1 MB limit');
    expect(res.results[0].errorCode).toBe('content_rejected');
    expect(res.results[0].detail).toBe(res.results[0].error);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('fails the account when uploadBlob answers an error', async () => {
    mockSession();
    mockFetch.mockImplementation(async (input: RequestInfo | URL) =>
      String(input).includes('uploadBlob') ? new Response('{}', { status: 413 }) : responseFor(String(input)));
    const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'p.jpg', { type: 'image/jpeg' });
    const res = await handleBlueskyUpload(formData({ video: jpeg }), USER_ID);
    expect(res.success).toBe(false);
    expect(res.results[0].error).toBe('Bluesky image upload failed (413)');
    expect(res.results[0].errorCode).toBe('publish_rejected');
    expect(res.results[0].detail).toBe('image upload: HTTP 413');
  });


  it('uploadVideo 401 carries the error name in detail, never the jwt or app password', async () => {
    mockSession();
    mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      savedCalls.push({ url, method: init?.method, headers: init?.headers, body: init?.body });
      if (url.includes('uploadVideo')) {
        return new Response(JSON.stringify({ error: 'InvalidToken' }), { status: 401 });
      }
      return responseFor(url);
    });
    const res = await handleBlueskyUpload(formData(), USER_ID);
    const result = res.results[0];
    expect(result?.success).toBe(false);
    expect(result?.accountId).toBe(DID);
    expect(result?.error).toBe('Bluesky video upload failed (401)');
    expect(result?.errorCode).toBe('token_expired');
    expect(result?.detail).toBe('video upload: HTTP 401 InvalidToken');
    expect(result?.error).not.toContain('jwt-1');
    expect(result?.error).not.toContain('app-pass-1');
    expect(result?.detail).not.toContain('jwt-1');
    expect(result?.detail).not.toContain('app-pass-1');
  });

  it('uploadVideo 401 without an error name reports only the status, never the jwt or app password', async () => {
    mockSession();
    mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      savedCalls.push({ url, method: init?.method, headers: init?.headers, body: init?.body });
      if (url.includes('uploadVideo')) {
        return new Response(JSON.stringify({}), { status: 401 });
      }
      return responseFor(url);
    });
    const res = await handleBlueskyUpload(formData(), USER_ID);
    const result = res.results[0];
    expect(result?.success).toBe(false);
    expect(result?.accountId).toBe(DID);
    expect(result?.error).toBe('Bluesky video upload failed (401)');
    expect(result?.errorCode).toBe('token_expired');
    expect(result?.detail).toBe('video upload: HTTP 401');
    expect(result?.error).not.toContain('jwt-1');
    expect(result?.error).not.toContain('app-pass-1');
  });

  it('unverified email fails before any video.bsky.app request', async () => {
    mockSession({ emailConfirmed: false });
    mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      savedCalls.push({ url: String(input), method: init?.method, headers: init?.headers, body: init?.body });
      return responseFor(String(input));
    });
    const res = await handleBlueskyUpload(formData(), USER_ID);
    expect(res.results[0]?.success).toBe(false);
    expect(res.results[0]?.error?.toLowerCase()).toContain('email');
    expect(savedCalls.some((call) => call.url.includes('video.bsky.app'))).toBe(false);
    await vi.waitFor(() => expect(recordAccountBreakReason).toHaveBeenCalledWith(USER_ID, 'bluesky', DID, expect.any(BlueskyError)));
    expect(clearEmailNotVerified).not.toHaveBeenCalled();
  });

  it('takes the unverified email notice off once a post goes out', async () => {
    mockHappyFetch();
    const res = await handleBlueskyUpload(formData(), USER_ID);
    expect(res.success).toBe(true);
    await vi.waitFor(() => expect(clearEmailNotVerified).toHaveBeenCalledExactlyOnceWith(USER_ID, DID));
  });

  it('a session without a PDS fails without calling getServiceAuth', async () => {
    mockSession({ didDoc: { service: [] } });
    mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      savedCalls.push({ url: String(input), method: init?.method, headers: init?.headers, body: init?.body });
      return responseFor(String(input));
    });
    const res = await handleBlueskyUpload(formData(), USER_ID);
    expect(res.results[0]?.success).toBe(false);
    expect(savedCalls.some((call) => call.url.includes('getServiceAuth'))).toBe(false);
  });

  it('emits publish_account_unauthorized when the stored app password is rejected', async () => {
    mockBlueskyLogin.mockRejectedValueOnce(
      new BlueskyError('invalid_credentials', 'Invalid Bluesky handle or app password.'),
    );
    const res = await handleBlueskyUpload(formData(), USER_ID);
    expect(res.results[0]?.success).toBe(false);
    expect(trackApiEvent).toHaveBeenCalledWith('publish_account_unauthorized', {
      provider: 'bluesky',
      account_id: DID,
      user_id: USER_ID,
      status: 401,
    });
  });

  it('does not emit publish_account_unauthorized when the Bluesky failure is not a credential failure', async () => {
    mockBlueskyLogin.mockRejectedValueOnce(new BlueskyError('unknown', 'Bluesky login failed.', { detail: 'login: socket hang up' }));
    await handleBlueskyUpload(formData(), USER_ID);
    expect(trackApiEvent).not.toHaveBeenCalled();
  });

  it('missing credential in the database becomes a per-account failure, not a 500', async () => {
    mockHappyFetch();
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(new Error('Social account not found for bluesky/did:plc:abc'));

    const res = await handleBlueskyUpload(formData({ did: [DID, 'did:plc:other'] }), USER_ID);
    expect(res.success).toBe(true);
    const results = (res as { results?: Array<{ success: boolean; accountId: string }> }).results ?? [];
    expect(results[0]?.success).toBe(false);
    expect(results[1]?.success).toBe(true);
  });

  it('flags a Bluesky account whose stored app password is empty', async () => {
    mockHappyFetch();
    vi.mocked(getSocialAccountTokens).mockResolvedValueOnce({
      tokens: { access_token: '' },
      account: {} as never,
    } as never);
    const res = await handleBlueskyUpload(formData({ did: DID }), USER_ID);
    const results = (res as { results?: Array<{ success: boolean; errorCode?: string }> }).results ?? [];
    expect(results[0]).toMatchObject({ success: false, errorCode: 'token_missing' });
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith(USER_ID, 'bluesky', DID);
    expect(mockBlueskyLogin).not.toHaveBeenCalled();
  });
});

describe('handleBlueskyUpload upstream failure detail', () => {
  function failStep(step: string, failure: () => Response) {
    mockSession();
    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      return url.includes(step) ? failure() : responseFor(url);
    });
  }

  function xrpc(status: number, error: string, message: string, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify({ error, message }), { status, headers });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    savedCalls.length = 0;
    mockFetch.mockReset();
    vi.mocked(getSocialAccountTokens).mockResolvedValue({
      tokens: { access_token: 'app-pass-1', handle: 'eu.bsky.social', did: DID },
      account: {} as never,
    });
  });

  it('service auth 401 classifies as token_expired with scrubbed detail and reports unauthorized', async () => {
    failStep('getServiceAuth', () => xrpc(401, 'AuthenticationRequired', 'Token has expired'));
    const res = await handleBlueskyUpload(formData(), USER_ID);
    expect(res.results[0]).toMatchObject({
      success: false,
      error: 'Bluesky service auth failed (401)',
      errorCode: 'token_expired',
      detail: 'service auth: HTTP 401 AuthenticationRequired: Token has expired',
    });
    expect(trackApiEvent).toHaveBeenCalledWith('publish_account_unauthorized', {
      provider: 'bluesky',
      account_id: DID,
      user_id: USER_ID,
      status: 401,
    });
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith(USER_ID, 'bluesky', DID);
  });

  it('video upload 429 classifies as upload_limit and carries Retry-After seconds', async () => {
    failStep('uploadVideo', () => xrpc(429, 'RateLimitExceeded', 'Rate Limit Exceeded', { 'retry-after': '120' }));
    const res = await handleBlueskyUpload(formData(), USER_ID);
    expect(res.results[0]).toMatchObject({
      success: false,
      error: 'Bluesky video upload failed (429)',
      errorCode: 'upload_limit',
      detail: 'video upload: HTTP 429 RateLimitExceeded: Rate Limit Exceeded',
      retryAfterSeconds: 120,
    });
  });

  it('video upload 429 parses an HTTP-date Retry-After', async () => {
    const retryAt = new Date(Date.now() + 180_000).toUTCString();
    failStep('uploadVideo', () => xrpc(429, 'RateLimitExceeded', 'Rate Limit Exceeded', { 'retry-after': retryAt }));
    const res = await handleBlueskyUpload(formData(), USER_ID);
    expect(res.results[0].errorCode).toBe('upload_limit');
    expect(res.results[0].retryAfterSeconds).toBeGreaterThanOrEqual(170);
    expect(res.results[0].retryAfterSeconds).toBeLessThanOrEqual(180);
  });

  it('image upload 413 classifies as publish_rejected with the upstream error in detail', async () => {
    failStep('uploadBlob', () => xrpc(413, 'BlobTooLarge', 'blob too large'));
    const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'p.jpg', { type: 'image/jpeg' });
    const res = await handleBlueskyUpload(formData({ video: jpeg }), USER_ID);
    expect(res.results[0]).toMatchObject({
      success: false,
      error: 'Bluesky image upload failed (413)',
      errorCode: 'publish_rejected',
      detail: 'image upload: HTTP 413 BlobTooLarge: blob too large',
    });
  });

  it('createRecord 400 classifies as publish_rejected with the upstream error in detail', async () => {
    failStep('createRecord', () => xrpc(400, 'InvalidRequest', 'record is invalid'));
    const res = await handleBlueskyUpload(formData(), USER_ID);
    expect(res.results[0]).toMatchObject({
      success: false,
      error: 'Bluesky post failed (400)',
      errorCode: 'publish_rejected',
      detail: 'post: HTTP 400 InvalidRequest: record is invalid',
    });
  });

  it('createRecord 503 with an empty body still names the step and status in detail', async () => {
    failStep('createRecord', () => new Response('{}', { status: 503 }));
    const res = await handleBlueskyUpload(formData(), USER_ID);
    expect(res.results[0]).toMatchObject({
      success: false,
      error: 'Bluesky post failed (503)',
      errorCode: 'transient',
      detail: 'post: HTTP 503',
    });
  });

  it('scrubs secrets from the upstream message and keeps them out of the error', async () => {
    failStep('uploadVideo', () => xrpc(500, 'InternalServerError', 'boom Bearer super-secret-token token=abc123'));
    const res = await handleBlueskyUpload(formData(), USER_ID);
    expect(res.results[0].error).toBe('Bluesky video upload failed (500)');
    expect(res.results[0].errorCode).toBe('transient');
    expect(res.results[0].detail).toBe('video upload: HTTP 500 InternalServerError: boom Bearer [redacted] token=[redacted]');
    expect(res.results[0].detail).not.toContain('super-secret-token');
    expect(res.results[0].detail).not.toContain('abc123');
  });

  it('caps a long upstream message in detail', async () => {
    failStep('createRecord', () => xrpc(400, 'InvalidRequest', 'x'.repeat(1000)));
    const res = await handleBlueskyUpload(formData(), USER_ID);
    expect(res.results[0].detail?.length).toBeLessThanOrEqual(300);
    expect(res.results[0].detail?.startsWith('post: HTTP 400 InvalidRequest: ')).toBe(true);
  });

  it('caps a long upstream error name in detail', async () => {
    failStep('createRecord', () => xrpc(400, 'E'.repeat(1000), 'record is invalid'));
    const res = await handleBlueskyUpload(formData(), USER_ID);
    expect(res.results[0].detail?.length).toBeLessThanOrEqual(300);
    expect(res.results[0].detail?.startsWith('post: HTTP 400 ')).toBe(true);
    expect(res.results[0].detail).toContain('record is invalid');
  });

  it('login 429 keeps the XRPC status and error in detail, out of the message', async () => {
    mockBlueskyLogin.mockRejectedValueOnce(
      Object.assign(new Error('Rate Limit Exceeded'), { status: 429, error: 'RateLimitExceeded' }),
    );
    const res = await handleBlueskyUpload(formData(), USER_ID);
    expect(res.results[0]).toMatchObject({
      success: false,
      error: 'Bluesky login failed.',
      errorCode: 'upload_limit',
      detail: 'login: HTTP 429 RateLimitExceeded: Rate Limit Exceeded',
    });
  });

  it('video job timeout carries the last poll HTTP error in detail', async () => {
    vi.useFakeTimers();
    try {
      failStep('getJobStatus', () => xrpc(503, 'InternalServerError', 'job store down'));
      const pending = handleBlueskyUpload(formData(), USER_ID);
      await vi.advanceTimersByTimeAsync(65_000);
      const res = await pending;
      expect(res.results[0]).toMatchObject({
        success: false,
        error: 'Bluesky video processing timed out',
        errorCode: 'transient',
        detail: 'video job status poll: HTTP 503 InternalServerError: job store down',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('video job timeout without a poll error still names the step in detail', async () => {
    vi.useFakeTimers();
    try {
      failStep('getJobStatus', () =>
        new Response(JSON.stringify({ jobStatus: { jobId: 'job-1', state: 'JOB_STATE_PROCESSING' } }), { status: 200 }));
      const pending = handleBlueskyUpload(formData(), USER_ID);
      await vi.advanceTimersByTimeAsync(65_000);
      const res = await pending;
      expect(res.results[0]).toMatchObject({
        success: false,
        error: 'Bluesky video processing timed out',
        errorCode: 'transient',
        detail: 'video job: still processing after 60 seconds',
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('handleBlueskyUpload first comment', () => {
  const POST_CID = 'bafyreib2rxk3rybk3aobmv5cjuql3bm2twh4jo5uxgf5kpqcsgz7soitae';

  function mockPostThenComment(commentStatus: number) {
    mockSession();
    mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      savedCalls.push({ url, method: init?.method, headers: init?.headers, body: init?.body });
      if (url.includes('createRecord')) {
        const record = (JSON.parse(String(init?.body)) as { record: { reply?: unknown } }).record;
        if (record.reply !== undefined) {
          return new Response(JSON.stringify({ uri: `at://${DID}/app.bsky.feed.post/comment-1`, cid: 'bafyreic' }), { status: commentStatus });
        }
        return new Response(JSON.stringify({ uri: `at://${DID}/app.bsky.feed.post/post-1`, cid: POST_CID }), { status: 200 });
      }
      return responseFor(url);
    });
  }

  function commentRecords(): Array<{ reply: { root: unknown; parent: unknown }; text: string }> {
    return savedCalls
      .filter((call) => call.url.includes('createRecord'))
      .map((call) => (JSON.parse(String(call.body)) as { record: { reply?: { root: unknown; parent: unknown }; text: string } }).record)
      .filter((record): record is { reply: { root: unknown; parent: unknown }; text: string } => record.reply !== undefined);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    savedCalls.length = 0;
    mockFetch.mockReset();
    vi.mocked(getSocialAccountTokens).mockResolvedValue({
      tokens: { access_token: 'app-pass-1', handle: 'eu.bsky.social', did: DID },
      account: {} as never,
    });
  });

  it('replies to the published post with its uri and cid as root and parent', async () => {
    mockPostThenComment(200);
    const res = await handleBlueskyUpload(formData({ firstComment: 'Link in bio' }), USER_ID);
    const ref = { uri: `at://${DID}/app.bsky.feed.post/post-1`, cid: POST_CID };
    expect(commentRecords()).toEqual([expect.objectContaining({ text: 'Link in bio', reply: { root: ref, parent: ref } })]);
    expect(res.results[0]).toEqual({ accountId: DID, success: true, postId: ref.uri });
  });

  it('does not reply without a first comment', async () => {
    mockPostThenComment(200);
    await handleBlueskyUpload(formData(), USER_ID);
    expect(commentRecords()).toEqual([]);
  });

  it('keeps the post published and warns when the reply is rejected', async () => {
    mockPostThenComment(500);
    const res = await handleBlueskyUpload(formData({ firstComment: 'Link in bio' }), USER_ID);
    expect(res.success).toBe(true);
    expect(res.results[0]).toMatchObject({ success: true, warnings: ['FIRST_COMMENT_FAILED'] });
    expect(markAccountNeedsReconnect).not.toHaveBeenCalled();
  });

  it('keeps the published post and replies even when last_used_at bookkeeping fails', async () => {
    mockPostThenComment(200);
    vi.mocked(touchSocialAccount).mockRejectedValueOnce(new Error('db down'));
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], 'photo.png', { type: 'image/png' });
    const res = await handleBlueskyUpload(formData({ video: png, firstComment: 'Link in bio' }), USER_ID);
    expect(res.success).toBe(true);
    expect(res.results[0]).toEqual({ accountId: DID, success: true, postId: `at://${DID}/app.bsky.feed.post/post-1` });
    expect(commentRecords()).toHaveLength(1);
  });

  it('warns FIRST_COMMENT_TOO_LONG over 300 graphemes without a second record', async () => {
    mockPostThenComment(200);
    const res = await handleBlueskyUpload(formData({ firstComment: 'x'.repeat(301) }), USER_ID);
    expect(res.results[0].warnings).toEqual(['FIRST_COMMENT_TOO_LONG']);
    expect(commentRecords()).toEqual([]);
  });

  it('rejects an over-length first comment before touching the network', async () => {
    mockPostThenComment(200);
    const res = await handleBlueskyUpload(formData({ firstComment: 'x'.repeat(1001) }), USER_ID);
    expect(res.success).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
