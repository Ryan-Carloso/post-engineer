import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/social-accounts', () => ({ touchSocialAccount: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })) }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/pinterest-tokens', () => ({ getValidPinterestAccessToken: vi.fn(async () => 'at-1') }));
vi.mock('@/lib/pinterest', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/pinterest')>()),
  createPinterestVideoPin: vi.fn(),
  publishPinterestImage: vi.fn(),
  publishPinterestVideo: vi.fn(),
  readPinterestMedia: vi.fn(),
  uploadPinterestVideo: vi.fn(),
}));

import { PinterestError } from '@/lib/errors';
import { handlePinterestUpload } from '@/lib/upload/pinterest-handler';
import { nextRemoteCheckAt, type PendingRemote, type PublishCall } from '@/lib/upload/remote-work';
import {
  createPinterestVideoPin,
  publishPinterestVideo,
  readPinterestMedia,
  uploadPinterestVideo,
} from '@/lib/pinterest';

const MP4_BYTES = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
const NOW = new Date('2027-02-01T10:00:00.000Z');
const PIN = { pinId: '999', permalink: 'https://www.pinterest.com/pin/999/' };

function formData(): FormData {
  const fd = new FormData();
  fd.append('video', new File([MP4_BYTES], 'clip.mp4', { type: 'video/mp4' }));
  fd.append('title', 'My pin');
  fd.append('description', 'The description');
  fd.append('boardId', 'board-1');
  fd.append('pinterestAccountIds', 'user-9');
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
  vi.mocked(uploadPinterestVideo).mockResolvedValue('m-1');
  vi.mocked(createPinterestVideoPin).mockResolvedValue(PIN);
  vi.mocked(readPinterestMedia).mockResolvedValue('ready');
});

describe('handlePinterestUpload on the alarm hop', () => {
  it('publishes a video whose media is ready on the first poll in the same call', async () => {
    const result = await handlePinterestUpload(formData(), 'user-1', publishCall({ remembered: [] }));

    expect(result.success).toBe(true);
    expect(result.results[0]).toMatchObject({ accountId: 'user-9', success: true, postId: '999' });
    expect(uploadPinterestVideo).toHaveBeenCalledTimes(1);
    expect(createPinterestVideoPin).toHaveBeenCalledWith(expect.objectContaining({ boardId: 'board-1' }), 'm-1');
    expect(publishPinterestVideo).not.toHaveBeenCalled();
  });

  it('records the media id before polling and parks the account with the next check time', async () => {
    vi.mocked(readPinterestMedia).mockResolvedValue('processing');
    const remembered: PendingRemote[] = [];

    const result = await handlePinterestUpload(formData(), 'user-1', publishCall({ remembered }));

    expect(result.success).toBe(false);
    const parked = result.results[0]!;
    expect(parked).toMatchObject({ accountId: 'user-9', success: false, errorCode: 'publish_processing' });
    expect(parked.pendingRemote).toEqual({
      id: 'm-1',
      checks: 1,
      firstCheckAt: NOW.toISOString(),
    });
    expect(remembered[0]).toEqual({ id: 'm-1', checks: 0, firstCheckAt: NOW.toISOString() });
    expect(nextRemoteCheckAt(parked.pendingRemote!, NOW).getTime()).toBeGreaterThan(NOW.getTime());
    expect(createPinterestVideoPin).not.toHaveBeenCalled();
  });

  it('resumes the parked media id on the next hop without uploading the video again', async () => {
    const resume: PendingRemote = { id: 'm-1', checks: 2, firstCheckAt: NOW.toISOString() };

    const result = await handlePinterestUpload(formData(), 'user-1', publishCall({ resume, remembered: [] }));

    expect(result.success).toBe(true);
    expect(result.results[0]).toMatchObject({ accountId: 'user-9', success: true, postId: '999' });
    expect(uploadPinterestVideo).not.toHaveBeenCalled();
    expect(readPinterestMedia).toHaveBeenCalledWith('at-1', 'm-1', expect.anything());
    expect(createPinterestVideoPin).toHaveBeenCalledWith(expect.anything(), 'm-1');
  });

  it('fails the account as a transient error once the check cap is reached', async () => {
    vi.mocked(readPinterestMedia).mockResolvedValue('processing');
    const resume: PendingRemote = { id: 'm-1', checks: 10, firstCheckAt: NOW.toISOString() };

    const result = await handlePinterestUpload(formData(), 'user-1', publishCall({ resume, remembered: [] }));

    expect(result.results[0]).toMatchObject({ accountId: 'user-9', success: false, errorCode: 'transient' });
    expect(result.results[0]!.error).toContain('Pinterest media');
    expect(result.results[0]!.pendingRemote).toBeUndefined();
    expect(createPinterestVideoPin).not.toHaveBeenCalled();
  });

  it('fails the account when the network reports the media processing failed', async () => {
    vi.mocked(readPinterestMedia).mockRejectedValue(
      new PinterestError('PINTEREST_MEDIA_FAILED: media processing failed', 502, { remoteTerminal: true }),
    );

    const result = await handlePinterestUpload(formData(), 'user-1', publishCall({ remembered: [] }));

    expect(result.results[0]).toMatchObject({
      accountId: 'user-9',
      success: false,
      errorCode: 'transient',
      remoteTerminal: true,
    });
    expect(createPinterestVideoPin).not.toHaveBeenCalled();
  });
});
