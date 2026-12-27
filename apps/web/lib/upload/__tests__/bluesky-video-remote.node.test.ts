import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

const mockBlueskyLogin = vi.hoisted(() => vi.fn());

vi.mock('@atproto/api', () => ({
  AtpAgent: class {
    login = mockBlueskyLogin;
  },
}));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
const mockLoggerWarn = vi.hoisted(() => vi.fn());
vi.mock('@/lib/logger', () => ({ logger: { warn: mockLoggerWarn, error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/account-needs-reconnect', () => ({ markAccountNeedsReconnect: vi.fn(async () => undefined) }));
vi.mock('@/lib/social-accounts', () => ({ getSocialAccountTokens: vi.fn(), touchSocialAccount: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })) }));

import { handleBlueskyUpload } from '@/lib/upload/bluesky-handler';
import { nextRemoteCheckAt, type PendingRemote, type PublishCall } from '@/lib/upload/remote-work';
import { getSocialAccountTokens, touchSocialAccount } from '@/lib/social-accounts';

const DID = 'did:plc:abc';
const POST_URI = `at://${DID}/app.bsky.feed.post/post-1`;
const NOW = new Date('2027-02-01T10:00:00.000Z');
const DID_DOC = { service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.example' }] };

const savedCalls: string[] = [];

function jobStatus(state: string, blob?: unknown): Response {
  return new Response(JSON.stringify({ jobStatus: { jobId: 'job-1', state, ...(blob === undefined ? {} : { blob }) } }), {
    status: 200,
  });
}

function respond(handler: (url: string) => Response): void {
  mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    savedCalls.push(url);
    return handler(url);
  });
}

function happyPath(status: () => Response): void {
  respond((url) => {
    if (url.includes('getServiceAuth')) return new Response(JSON.stringify({ token: 'service-token-1' }), { status: 200 });
    if (url.includes('uploadVideo')) return new Response(JSON.stringify({ jobId: 'job-1' }), { status: 200 });
    if (url.includes('getJobStatus')) return status();
    if (url.includes('createRecord')) return new Response(JSON.stringify({ uri: POST_URI, cid: 'cid-1' }), { status: 200 });
    return new Response('{}', { status: 404 });
  });
}

function formData(): FormData {
  const fd = new FormData();
  fd.append('video', new File([new Uint8Array(1000)], 'clip.mp4', { type: 'video/mp4' }));
  fd.append('caption', 'meu vídeo');
  fd.append('did', DID);
  return fd;
}

interface CallOptions {
  resume?: PendingRemote | null;
  remembered: PendingRemote[];
}

function publishCall(options: CallOptions): PublishCall {
  let now = NOW.getTime();
  return {
    signal: new AbortController().signal,
    resumeFor: () => options.resume ?? null,
    remember: async (_accountId, remote) => {
      options.remembered.push(remote);
    },
    clock: () => new Date(now),
    sleep: async (milliseconds) => {
      now += milliseconds;
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  savedCalls.length = 0;
  mockFetch.mockReset();
  mockBlueskyLogin.mockResolvedValue({
    success: true,
    data: { did: DID, handle: 'eu.bsky.social', accessJwt: 'jwt-1', emailConfirmed: true, didDoc: DID_DOC },
  });
  vi.mocked(getSocialAccountTokens).mockResolvedValue({
    tokens: { access_token: 'app-pass-1', handle: 'eu.bsky.social', did: DID },
    account: {} as never,
  });
});

describe('handleBlueskyUpload on the alarm hop', () => {
  it('posts in the same call when the video job is already finished', async () => {
    happyPath(() => jobStatus('JOB_STATE_COMPLETED', { $link: 'bafk-video' }));

    const result = await handleBlueskyUpload(formData(), 'user-1', publishCall({ remembered: [] }));

    expect(result.success).toBe(true);
    expect(result.results?.[0]).toMatchObject({ accountId: DID, success: true, postId: POST_URI });
    expect(savedCalls.filter((url) => url.includes('uploadVideo'))).toHaveLength(1);
    expect(savedCalls.filter((url) => url.includes('createRecord'))).toHaveLength(1);
    expect(touchSocialAccount).toHaveBeenCalledWith(expect.anything(), 'user-1', 'bluesky', DID);
  });

  it('parks the account with the job id when the video is still processing', async () => {
    happyPath(() => jobStatus('JOB_STATE_PROCESSING'));
    const remembered: PendingRemote[] = [];

    const result = await handleBlueskyUpload(formData(), 'user-1', publishCall({ remembered }));

    const parked = result.results?.[0];
    expect(parked).toMatchObject({ accountId: DID, success: false, errorCode: 'publish_processing' });
    expect(parked?.pendingRemote).toEqual({ id: 'job-1', checks: 1, firstCheckAt: NOW.toISOString() });
    expect(remembered[0]).toEqual({ id: 'job-1', checks: 0, firstCheckAt: NOW.toISOString() });
    expect(nextRemoteCheckAt(parked!.pendingRemote!, NOW).getTime()).toBeGreaterThan(NOW.getTime());
    expect(savedCalls.filter((url) => url.includes('createRecord'))).toHaveLength(0);
  });

  it('resumes the parked job on the next hop without uploading the video again', async () => {
    happyPath(() => jobStatus('JOB_STATE_COMPLETED', { $link: 'bafk-video' }));
    const resume: PendingRemote = { id: 'job-1', checks: 3, firstCheckAt: NOW.toISOString() };

    const result = await handleBlueskyUpload(formData(), 'user-1', publishCall({ resume, remembered: [] }));

    expect(result.success).toBe(true);
    expect(result.results?.[0]).toMatchObject({ success: true, postId: POST_URI });
    expect(savedCalls.filter((url) => url.includes('uploadVideo'))).toHaveLength(0);
    expect(savedCalls.some((url) => url.includes('jobId=job-1'))).toBe(true);
  });

  it('fails the account as a transient error once the check cap is reached', async () => {
    happyPath(() => jobStatus('JOB_STATE_PROCESSING'));
    const resume: PendingRemote = { id: 'job-1', checks: 10, firstCheckAt: NOW.toISOString() };

    const result = await handleBlueskyUpload(formData(), 'user-1', publishCall({ resume, remembered: [] }));

    expect(result.results?.[0]).toMatchObject({ accountId: DID, success: false, errorCode: 'transient' });
    expect(result.results?.[0]?.detail).toBeUndefined();
    expect(result.results?.[0]?.pendingRemote).toBeUndefined();
    expect(savedCalls.filter((url) => url.includes('createRecord'))).toHaveLength(0);
  });

  it('fails the account when the network reports the video job failed', async () => {
    happyPath(() => jobStatus('JOB_STATE_FAILED'));

    const result = await handleBlueskyUpload(formData(), 'user-1', publishCall({ remembered: [] }));

    expect(result.results?.[0]).toMatchObject({
      accountId: DID,
      success: false,
      error: 'Bluesky video processing failed',
      retryAfterSeconds: 2 * 60 * 60,
      remoteTerminal: true,
    });
    expect(result.results?.[0]?.detail).toBeUndefined();
    expect(mockLoggerWarn).toHaveBeenCalledWith('[bluesky] video job failed', {
      provider: 'bluesky',
      reason: 'JOB_STATE_FAILED without upstream error',
    });
    expect(savedCalls.filter((url) => url.includes('createRecord'))).toHaveLength(0);
  });

  it('preserves the scrubbed upstream job error as detail and warns with it', async () => {
    happyPath(
      () =>
        new Response(
          JSON.stringify({
            jobStatus: {
              jobId: 'job-1',
              state: 'JOB_STATE_FAILED',
              error: 'EncodingFailed',
              message: 'could not transcode /srv/media/clip.mp4 token=super-secret-value',
            },
          }),
          { status: 200 },
        ),
    );

    const result = await handleBlueskyUpload(formData(), 'user-1', publishCall({ remembered: [] }));

    expect(result.results?.[0]?.error).toBe('Bluesky video processing failed');
    expect(result.results?.[0]?.detail).toBe(
      'EncodingFailed: could not transcode <path>/clip.mp4 token=[redacted]',
    );
    expect(result.results?.[0]?.retryAfterSeconds).toBe(2 * 60 * 60);
    expect(mockLoggerWarn).toHaveBeenCalledWith('[bluesky] video job failed', {
      provider: 'bluesky',
      reason: 'EncodingFailed: could not transcode <path>/clip.mp4 token=[redacted]',
    });
  });

  it('logs a non-OK job status poll instead of silently treating it as processing', async () => {
    happyPath(() => new Response('{}', { status: 503 }));
    const remembered: PendingRemote[] = [];

    const result = await handleBlueskyUpload(formData(), 'user-1', publishCall({ remembered }));

    expect(result.results?.[0]).toMatchObject({ success: false, errorCode: 'publish_processing' });
    expect(mockLoggerWarn).toHaveBeenCalledWith('[bluesky] video job status poll failed', {
      provider: 'bluesky',
      status: 503,
      detail: 'video job status poll: HTTP 503',
    });
  });

  it('surfaces the last poll HTTP error when the check cap is reached on a failing poll', async () => {
    happyPath(
      () =>
        new Response(JSON.stringify({ error: 'AuthenticationRequired', message: 'Token has expired' }), { status: 401 }),
    );
    const resume: PendingRemote = { id: 'job-1', checks: 10, firstCheckAt: NOW.toISOString() };

    const result = await handleBlueskyUpload(formData(), 'user-1', publishCall({ resume, remembered: [] }));

    expect(result.results?.[0]).toMatchObject({
      accountId: DID,
      success: false,
      error: 'Bluesky video job was still processing after 11 checks',
      errorCode: 'token_expired',
      detail: 'video job status poll: HTTP 401 AuthenticationRequired: Token has expired',
    });
    expect(result.results?.[0]?.pendingRemote).toBeUndefined();
  });

  it('classifies a capped poll 429 as upload_limit with its Retry-After', async () => {
    happyPath(
      () =>
        new Response(JSON.stringify({ error: 'RateLimitExceeded', message: 'Rate Limit Exceeded' }), {
          status: 429,
          headers: { 'retry-after': '90' },
        }),
    );
    const resume: PendingRemote = { id: 'job-1', checks: 10, firstCheckAt: NOW.toISOString() };

    const result = await handleBlueskyUpload(formData(), 'user-1', publishCall({ resume, remembered: [] }));

    expect(result.results?.[0]).toMatchObject({
      accountId: DID,
      success: false,
      errorCode: 'upload_limit',
      detail: 'video job status poll: HTTP 429 RateLimitExceeded: Rate Limit Exceeded',
      retryAfterSeconds: 90,
    });
  });
});
