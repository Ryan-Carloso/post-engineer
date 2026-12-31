import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/social-accounts', () => ({ getSocialAccountTokens: vi.fn(), touchSocialAccount: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })) }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/account-needs-reconnect', () => ({ markAccountNeedsReconnect: vi.fn(async () => undefined) }));
vi.mock('@/lib/threespeak', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/threespeak')>()),
  publishThreespeakUploadedVideo: vi.fn(),
}));
vi.mock('@/lib/upload/resumable/threespeak', () => ({ createThreespeakResumableUpload: vi.fn() }));

import { trackApiEvent } from '@/lib/analytics';
import { ThreespeakError, THREESPEAK_VIDEO_MAX_BYTES, publishThreespeakUploadedVideo } from '@/lib/threespeak';
import { handleThreespeakUpload } from '@/lib/upload/threespeak-handler';
import { createThreespeakResumableUpload, type ThreespeakUploadState } from '@/lib/upload/resumable/threespeak';
import type { UploadHop } from '@/lib/upload/resumable/hop';
import { getSocialAccountTokens, touchSocialAccount } from '@/lib/social-accounts';
import { markAccountNeedsReconnect } from '@/lib/account-needs-reconnect';

const MP4_BYTES = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
const EMBED_URL = 'https://play.3speak.tv/embed?v=alice/abc12345';
const STATE: ThreespeakUploadState = {
  kind: 'threespeak',
  v: 1,
  sessionUri: 'https://embed.test/uploads/up-1',
  token: 'upload-token-1',
  permlink: 'abc12345',
  embedUrl: EMBED_URL,
  offset: 4,
  total: 12,
  restarts: 0,
};

type Step = { done: true; result: { permlink: string; embedUrl: string; state: ThreespeakUploadState } } | { done: false; state: ThreespeakUploadState };
const FINAL_STATE: ThreespeakUploadState = { ...STATE, offset: STATE.total };

function uploadStub(step: Step, seen: { state: ThreespeakUploadState | undefined } = { state: undefined }) {
  return {
    start: vi.fn(async () => STATE),
    continue: vi.fn(async (state: ThreespeakUploadState) => {
      seen.state = state;
      return step;
    }),
  };
}

function formData(overrides: { caption?: string | null; video?: File | null; ids?: string[] } = {}): FormData {
  const fd = new FormData();
  const video = overrides.video === undefined ? new File([MP4_BYTES], 'clip.mp4', { type: 'video/mp4' }) : overrides.video;
  if (video !== null) fd.append('video', video);
  const caption = overrides.caption === undefined ? 'my post' : overrides.caption;
  if (caption !== null) fd.append('caption', caption);
  for (const id of overrides.ids ?? ['alice']) fd.append('threespeakAccountIds', id);
  return fd;
}

function tokens(value: Record<string, unknown>): never {
  return { tokens: value } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSocialAccountTokens).mockResolvedValue(tokens({ access_token: '5Kpostingkey', handle: 'alice' }));
  vi.mocked(publishThreespeakUploadedVideo).mockResolvedValue({
    videoId: 'abc12345',
    permalink: 'https://3speak.tv/watch?v=alice/abc12345',
  });
  vi.mocked(createThreespeakResumableUpload).mockReturnValue(
    uploadStub({ done: true, result: { permlink: 'abc12345', embedUrl: EMBED_URL, state: FINAL_STATE } }) as never,
  );
});

describe('handleThreespeakUpload', () => {
  it("uploads the video, publishes it on the owner's Hive account and records use", async () => {
    const result = await handleThreespeakUpload(formData({ caption: '  my post  ' }), 'user-1');
    expect(result).toEqual({
      success: true,
      results: [{ accountId: 'alice', success: true, postId: 'abc12345', permalink: 'https://3speak.tv/watch?v=alice/abc12345' }],
    });
    expect(getSocialAccountTokens).toHaveBeenCalledWith(expect.anything(), 'user-1', '3speak', 'alice');
    expect(vi.mocked(createThreespeakResumableUpload)).toHaveBeenCalledWith({
      owner: 'alice',
      filename: 'clip.mp4',
      contentType: 'video/mp4',
    });
    expect(vi.mocked(publishThreespeakUploadedVideo).mock.calls[0][0]).toMatchObject({
      username: 'alice',
      postingKey: '5Kpostingkey',
      embedPermlink: 'abc12345',
      embedUrl: EMBED_URL,
      caption: 'my post',
    });
    expect(touchSocialAccount).toHaveBeenCalledWith(expect.anything(), 'user-1', '3speak', 'alice');
  });

  it('hands the invocation deadline to the 3Speak publish', async () => {
    const call = new AbortController();
    await handleThreespeakUpload(formData(), 'user-1', undefined, call.signal);
    expect(vi.mocked(publishThreespeakUploadedVideo).mock.calls[0][0]).toMatchObject({ signal: call.signal });
  });

  it.each([
    ['no account', { ids: [] as string[] }, 'At least one 3Speak account is required'],
    ['missing caption', { caption: null }, 'Caption is required'],
    ['blank caption', { caption: '   ' }, 'Caption is required'],
    ['missing video', { video: null }, 'Video file is required'],
    ['non-video bytes', { video: new File(['not a video!'], 'x.mp4', { type: 'video/mp4' }) }, 'MP4 or MOV'],
  ])('rejects %s before calling 3Speak', async (_name, overrides, message) => {
    const result = await handleThreespeakUpload(formData(overrides), 'user-1');
    expect(result.success).toBe(false);
    expect(result.results[0].error).toContain(message);
    expect(result.results[0].errorCode).toBe('content_rejected');
    expect(publishThreespeakUploadedVideo).not.toHaveBeenCalled();
  });

  it('reports an account without a stored posting key without calling 3Speak', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue(tokens({}));
    const result = await handleThreespeakUpload(formData(), 'user-1');
    expect(result).toEqual({ success: false, results: [{ accountId: 'alice', success: false, error: '3Speak posting key not found', errorCode: 'token_missing' }] });
    expect(publishThreespeakUploadedVideo).not.toHaveBeenCalled();
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith('user-1', '3speak', 'alice');
  });

  it('reports an account without a stored Hive username without calling 3Speak', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue(tokens({ access_token: '5Kpostingkey' }));
    const result = await handleThreespeakUpload(formData(), 'user-1');
    expect(result).toEqual({ success: false, results: [{ accountId: 'alice', success: false, error: '3Speak Hive username not found', errorCode: 'token_missing' }] });
    expect(publishThreespeakUploadedVideo).not.toHaveBeenCalled();
  });

  it('emits publish_account_unauthorized when the stored posting key is dead', async () => {
    vi.mocked(publishThreespeakUploadedVideo).mockRejectedValueOnce(
      new ThreespeakError('invalid_credentials', 'Could not decrypt the 3Speak login memo with this posting key.'),
    );
    const result = await handleThreespeakUpload(formData(), 'user-1');
    expect(result.results[0]).toEqual({
      accountId: 'alice',
      success: false,
      error: 'Could not decrypt the 3Speak login memo with this posting key.',
      errorCode: 'token_expired',
    });
    expect(trackApiEvent).toHaveBeenCalledWith('publish_account_unauthorized', {
      provider: '3speak',
      account_id: 'alice',
      user_id: 'user-1',
      status: 401,
    });
  });

  it('rejects a video over the 2GB limit before buffering it', async () => {
    const big = new File([MP4_BYTES], 'clip.mp4', { type: 'video/mp4' });
    Object.defineProperty(big, 'size', { value: THREESPEAK_VIDEO_MAX_BYTES + 1 });
    const result = await handleThreespeakUpload(formData({ video: big }), 'user-1');
    expect(result).toEqual({
      success: false,
      results: [{ accountId: '', success: false, error: 'Video exceeds the 3Speak 2GB limit', errorCode: 'content_rejected', detail: 'Video exceeds the 3Speak 2GB limit' }],
    });
    expect(publishThreespeakUploadedVideo).not.toHaveBeenCalled();
  });

  it('continues with the remaining accounts after one fails', async () => {
    vi.mocked(publishThreespeakUploadedVideo)
      .mockRejectedValueOnce(new Error('upload failed'))
      .mockResolvedValueOnce({ videoId: 'video-2', permalink: 'https://3speak.tv/watch?v=bob/video-2' });
    const result = await handleThreespeakUpload(formData({ ids: ['alice', 'bob'] }), 'user-1');
    expect(result.success).toBe(true);
    expect(result.results).toEqual([
      { accountId: 'alice', success: false, error: 'upload failed', errorCode: 'transient' },
      { accountId: 'bob', success: true, postId: 'video-2', permalink: 'https://3speak.tv/watch?v=bob/video-2' },
    ]);
  });
});

describe('handleThreespeakUpload across invocations', () => {
  it('parks the account at the deadline with the upload state instead of failing', async () => {
    vi.mocked(createThreespeakResumableUpload).mockReturnValue(
      uploadStub({ done: false, state: STATE }) as never,
    );
    const hop: UploadHop = { deadline: new Date(Date.now() + 240_000) };
    const result = await handleThreespeakUpload(formData(), 'user-1', hop);

    expect(result.success).toBe(false);
    expect(result.pending).toEqual([{ accountId: 'alice', state: STATE, reason: 'deadline' }]);
    expect(result.results[0]).toMatchObject({ accountId: 'alice', success: false, errorCode: 'transient' });
    expect(publishThreespeakUploadedVideo).not.toHaveBeenCalled();
  });

  it('resumes the saved upload on the next hop and publishes once it is complete', async () => {
    const seen: { state: ThreespeakUploadState | undefined } = { state: undefined };
    vi.mocked(createThreespeakResumableUpload).mockReturnValue(
      uploadStub({ done: true, result: { permlink: 'abc12345', embedUrl: EMBED_URL, state: FINAL_STATE } }, seen) as never,
    );
    const hop: UploadHop = { states: { alice: STATE } };
    const result = await handleThreespeakUpload(formData(), 'user-1', hop);

    expect(seen.state).toEqual(STATE);
    expect(publishThreespeakUploadedVideo).toHaveBeenCalledTimes(1);
    expect(result.results[0]).toMatchObject({ accountId: 'alice', success: true, postId: 'abc12345' });
    expect(result.pending).toEqual([]);
  });

  it('keeps the finished upload state in pending when publishing fails after the upload', async () => {
    vi.mocked(publishThreespeakUploadedVideo).mockRejectedValueOnce(
      new ThreespeakError('publish_failed', 'Hive post published but 3Speak embed link failed.', { status: 500 }),
    );
    const hop: UploadHop = { states: { alice: STATE } };
    const result = await handleThreespeakUpload(formData(), 'user-1', hop);

    expect(result.pending).toEqual([{ accountId: 'alice', state: FINAL_STATE, reason: 'failed' }]);
    expect(result.results[0]).toMatchObject({
      accountId: 'alice',
      success: false,
      error: 'Hive post published but 3Speak embed link failed.',
    });
  });

  it('fails the account without a resume state when the upload session cannot be restarted', async () => {
    const upload = uploadStub({ done: true, result: { permlink: 'abc12345', embedUrl: EMBED_URL, state: FINAL_STATE } });
    vi.mocked(createThreespeakResumableUpload).mockReturnValue(upload as never);
    upload.continue.mockRejectedValueOnce(
      new ThreespeakError('upload_failed', '3Speak upload failed: the upload made no progress', { status: 503 }),
    );
    const hop: UploadHop = { states: { alice: STATE } };
    const result = await handleThreespeakUpload(formData(), 'user-1', hop);

    expect(result.pending).toEqual([]);
    expect(result.results[0]).toMatchObject({
      accountId: 'alice',
      success: false,
      error: '3Speak upload failed: the upload made no progress',
      errorCode: 'transient',
    });
  });
});
