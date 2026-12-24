import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/social-accounts', () => ({ touchSocialAccount: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })) }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/fanvue-tokens', () => ({ getValidFanvueAccessToken: vi.fn(async () => 'at-1') }));
vi.mock('@/lib/fanvue-media', () => ({
  fetchFanvueMedia: vi.fn(),
  uploadVideoToFanvueVault: vi.fn(),
  waitForFanvueMediaReady: vi.fn(),
}));
vi.mock('@/lib/fanvue-posts', () => ({
  createFanvuePost: vi.fn(),
  FANVUE_POST_TEXT_MAX_LENGTH: 5000,
}));

import { FanvueError } from '@/lib/errors';
import { handleFanvueUpload } from '@/lib/upload/fanvue-handler';
import { nextRemoteCheckAt, type PendingRemote, type PublishCall } from '@/lib/upload/remote-work';
import { fetchFanvueMedia, uploadVideoToFanvueVault, waitForFanvueMediaReady } from '@/lib/fanvue-media';
import { createFanvuePost } from '@/lib/fanvue-posts';

const MP4_BYTES = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
const NOW = new Date('2027-02-01T10:00:00.000Z');
const PUBLISH_AT = new Date(Date.now() + 60 * 60_000).toISOString();

function formData(overrides: { publishAt?: string | null } = {}): FormData {
  const fd = new FormData();
  fd.append('video', new File([MP4_BYTES], 'clip.mp4', { type: 'video/mp4' }));
  fd.append('title', 'My post');
  fd.append('description', 'The description');
  fd.append('fanvueAccountIds', 'fan-9');
  const publishAt = overrides.publishAt === undefined ? null : overrides.publishAt;
  if (publishAt !== null) fd.append('publishAt', publishAt);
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
  vi.mocked(uploadVideoToFanvueVault).mockResolvedValue('media-1');
  vi.mocked(fetchFanvueMedia).mockResolvedValue({ status: 'ready', errorReason: null });
  vi.mocked(waitForFanvueMediaReady).mockResolvedValue({ status: 'ready', errorReason: null });
  vi.mocked(createFanvuePost).mockResolvedValue({ postId: 'post-1' });
});

describe('handleFanvueUpload on the alarm hop', () => {
  it('posts in the same call when the media is already ready', async () => {
    const result = await handleFanvueUpload(formData(), 'user-1', publishCall({ remembered: [] }));

    expect(result.success).toBe(true);
    expect(result.results[0]).toMatchObject({ accountId: 'fan-9', success: true, postId: 'post-1' });
    expect(uploadVideoToFanvueVault).toHaveBeenCalledTimes(1);
    expect(createFanvuePost).toHaveBeenCalledWith(expect.objectContaining({ mediaUuid: 'media-1' }));
    expect(waitForFanvueMediaReady).not.toHaveBeenCalled();
  });

  it('parks the account with the media uuid while Fanvue processes the video', async () => {
    vi.mocked(fetchFanvueMedia).mockResolvedValue({ status: 'processing', errorReason: null });
    const remembered: PendingRemote[] = [];

    const result = await handleFanvueUpload(formData(), 'user-1', publishCall({ remembered }));

    const parked = result.results[0]!;
    expect(parked).toMatchObject({ accountId: 'fan-9', success: false, errorCode: 'publish_processing' });
    expect(parked.pendingRemote).toEqual({ id: 'media-1', checks: 1, firstCheckAt: NOW.toISOString() });
    expect(remembered[0]).toEqual({ id: 'media-1', checks: 0, firstCheckAt: NOW.toISOString() });
    expect(nextRemoteCheckAt(parked.pendingRemote!, NOW).getTime()).toBeGreaterThan(NOW.getTime());
    expect(createFanvuePost).not.toHaveBeenCalled();
  });

  it('resumes the parked media on the next hop and only then creates the post', async () => {
    const resume: PendingRemote = { id: 'media-1', checks: 2, firstCheckAt: NOW.toISOString() };

    const result = await handleFanvueUpload(formData(), 'user-1', publishCall({ resume, remembered: [] }));

    expect(result.success).toBe(true);
    expect(result.results[0]).toMatchObject({ success: true, postId: 'post-1' });
    expect(uploadVideoToFanvueVault).not.toHaveBeenCalled();
    expect(fetchFanvueMedia).toHaveBeenCalledWith('at-1', 'media-1');
    expect(createFanvuePost).toHaveBeenCalledWith(expect.objectContaining({ mediaUuid: 'media-1' }));
  });

  it('keeps the native publish time on the post it schedules on the network', async () => {
    const result = await handleFanvueUpload(
      formData({ publishAt: PUBLISH_AT }),
      'user-1',
      publishCall({ remembered: [] }),
    );

    expect(result.success).toBe(true);
    expect(createFanvuePost).toHaveBeenCalledWith(expect.objectContaining({ publishAt: PUBLISH_AT }));
  });

  it('schedules the native post on the hop where the media becomes ready, not before', async () => {
    vi.mocked(fetchFanvueMedia).mockResolvedValue({ status: 'processing', errorReason: null });
    const first = await handleFanvueUpload(formData({ publishAt: PUBLISH_AT }), 'user-1', publishCall({ remembered: [] }));
    expect(createFanvuePost).not.toHaveBeenCalled();
    expect(first.results[0]?.pendingRemote).toBeDefined();

    vi.mocked(fetchFanvueMedia).mockResolvedValue({ status: 'ready', errorReason: null });
    const second = await handleFanvueUpload(
      formData({ publishAt: PUBLISH_AT }),
      'user-1',
      publishCall({ resume: first.results[0]!.pendingRemote!, remembered: [] }),
    );
    expect(second.results[0]).toMatchObject({ success: true, postId: 'post-1' });
    expect(createFanvuePost).toHaveBeenCalledWith(expect.objectContaining({ publishAt: PUBLISH_AT }));
  });

  it('fails the account as a transient error once the check cap is reached', async () => {
    vi.mocked(fetchFanvueMedia).mockResolvedValue({ status: 'processing', errorReason: null });
    const resume: PendingRemote = { id: 'media-1', checks: 10, firstCheckAt: NOW.toISOString() };

    const result = await handleFanvueUpload(formData(), 'user-1', publishCall({ resume, remembered: [] }));

    expect(result.results[0]).toMatchObject({ accountId: 'fan-9', success: false, errorCode: 'transient' });
    expect(result.results[0]!.pendingRemote).toBeUndefined();
    expect(createFanvuePost).not.toHaveBeenCalled();
  });

  it('fails the account when Fanvue reports the media processing failed', async () => {
    vi.mocked(fetchFanvueMedia).mockResolvedValue({ status: 'error', errorReason: 'unsupported_format' });

    const result = await handleFanvueUpload(formData(), 'user-1', publishCall({ remembered: [] }));

    expect(result.results[0]).toMatchObject({
      accountId: 'fan-9',
      success: false,
      errorCode: 'transient',
      remoteTerminal: true,
    });
    expect(result.results[0]!.error).toContain('unsupported_format');
    expect(createFanvuePost).not.toHaveBeenCalled();
  });

  it('still waits inside the call when no alarm hop is given', async () => {
    await handleFanvueUpload(formData(), 'user-1');

    expect(waitForFanvueMediaReady).toHaveBeenCalledWith('at-1', 'media-1');
    expect(fetchFanvueMedia).not.toHaveBeenCalled();
    expect(createFanvuePost).toHaveBeenCalledTimes(1);
  });
});

describe('handleFanvueUpload media failures', () => {
  it('reports an upload failure as an account failure without pending state', async () => {
    vi.mocked(uploadVideoToFanvueVault).mockRejectedValue(new FanvueError('FANVUE_UPLOAD_FAILED: status 502', 502));

    const result = await handleFanvueUpload(formData(), 'user-1', publishCall({ remembered: [] }));

    expect(result.results[0]).toMatchObject({ accountId: 'fan-9', success: false, errorCode: 'transient' });
    expect(result.results[0]!.pendingRemote).toBeUndefined();
  });
});
