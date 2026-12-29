import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/social-accounts', () => ({ getSocialAccountTokens: vi.fn(), touchSocialAccount: vi.fn() }));
vi.mock('@/lib/upload/fresh-token', () => ({ getFreshSocialAccountTokens: vi.fn() }));
vi.mock('@/lib/social-token-refresh-deps', () => ({ refreshAccountTokenNow: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service' })) }));
vi.mock('@/lib/upload/account-unauthorized', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/upload/account-unauthorized')>()),
  reportAccountUnauthorized: vi.fn(),
}));
vi.mock('@/lib/tumblr', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tumblr')>()),
  createTumblrPost: vi.fn(),
}));

import { TumblrError } from '@/lib/errors';
import { refreshAccountTokenNow } from '@/lib/social-token-refresh-deps';
import { getSocialAccountTokens, touchSocialAccount } from '@/lib/social-accounts';
import { getFreshSocialAccountTokens } from '@/lib/upload/fresh-token';
import { reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { createTumblrPost } from '@/lib/tumblr';
import { handleTumblrUpload } from '@/lib/upload/tumblr-handler';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const TOKEN = 'tumblr-access-1';

function formData(overrides: { caption?: string | null; file?: File | null; ids?: string[] } = {}): FormData {
  const fd = new FormData();
  const file = overrides.file === undefined ? new File([PNG], 'pic.png', { type: 'image/png' }) : overrides.file;
  if (file !== null) fd.append('image', file);
  const caption = overrides.caption === undefined ? 'hello tumblr' : overrides.caption;
  if (caption !== null) fd.append('caption', caption);
  for (const id of overrides.ids ?? ['blog-uuid-1']) fd.append('tumblrAccountIds', id);
  return fd;
}

function stored(overrides: { token?: string; metadata?: Record<string, unknown> } = {}): never {
  return {
    account: {
      id: 'row-1',
      providerAccountId: 'blog-uuid-1',
      accountMetadata: overrides.metadata ?? { blogIdentifier: 'blog-uuid-1', blogName: 'alpha' },
    },
    tokens: { access_token: overrides.token ?? TOKEN },
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSocialAccountTokens).mockResolvedValue(stored());
  vi.mocked(getFreshSocialAccountTokens).mockResolvedValue(stored());
  vi.mocked(createTumblrPost).mockResolvedValue({ id: '987654', url: 'https://alpha.tumblr.com/post/987654' });
});

describe('handleTumblrUpload', () => {
  it('publishes a carousel sent under the image field name', async () => {
    const fd = new FormData();
    fd.append('caption', 'two photos');
    fd.append('tumblrAccountIds', 'blog-uuid-1');
    fd.append('image', new File([PNG], 'one.png', { type: 'image/png' }));
    fd.append('image', new File([PNG], 'two.png', { type: 'image/png' }));
    const result = await handleTumblrUpload(fd, 'user-1', 'log-test', 0);
    expect(result.success).toBe(true);
    expect(createTumblrPost).toHaveBeenCalledWith(
      expect.objectContaining({ mediaItems: expect.arrayContaining([expect.objectContaining({ filename: 'two.png' })]) }),
    );
  });

  it('publishes every carousel image in one post', async () => {
    const fd = new FormData();
    fd.append('caption', 'two photos');
    fd.append('tumblrAccountIds', 'blog-uuid-1');
    fd.append('video', new File([PNG], 'one.png', { type: 'image/png' }));
    fd.append('video', new File([PNG], 'two.png', { type: 'image/png' }));
    const result = await handleTumblrUpload(fd, 'user-1', 'log-test', 0);
    expect(result.success).toBe(true);
    expect(createTumblrPost).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaItems: [
          expect.objectContaining({ contentType: 'image/png', filename: 'one.png' }),
          expect.objectContaining({ contentType: 'image/png', filename: 'two.png' }),
        ],
      }),
    );
  });

  it('rejects a video post carrying extra files instead of dropping them', async () => {
    const fd = new FormData();
    fd.append('caption', 'clip plus extras');
    fd.append('tumblrAccountIds', 'blog-uuid-1');
    fd.append('video', new File([new Uint8Array([0, 0, 0, 24])], 'clip.mp4', { type: 'video/mp4' }));
    fd.append('video', new File([PNG], 'extra.png', { type: 'image/png' }));
    const result = await handleTumblrUpload(fd, 'user-1', 'log-test', 0);
    expect(result.success).toBe(false);
    expect(createTumblrPost).not.toHaveBeenCalled();
  });

  it('publishes the image to the stored blog and records use', async () => {
    const result = await handleTumblrUpload(formData({ caption: '  hello tumblr  ' }), 'user-1', 'log-test', 0);
    expect(result).toEqual({
      success: true,
      results: [{ accountId: 'blog-uuid-1', success: true, postId: '987654', permalink: 'https://alpha.tumblr.com/post/987654' }],
    });
    expect(getSocialAccountTokens).toHaveBeenCalledWith(expect.anything(), 'user-1', 'tumblr', 'blog-uuid-1');
    expect(vi.mocked(createTumblrPost).mock.calls[0][0]).toMatchObject({
      blogIdentifier: 'blog-uuid-1',
      blogName: 'alpha',
      accessToken: TOKEN,
      text: 'hello tumblr',
      media: { contentType: 'image/png', filename: 'pic.png' },
    });
    expect(touchSocialAccount).toHaveBeenCalledWith(expect.anything(), 'user-1', 'tumblr', 'blog-uuid-1');
  });

  it('accepts a video for a verified blog', async () => {
    const result = await handleTumblrUpload(
      formData({ file: new File([new Uint8Array([1, 2, 3])], 'clip.mov', { type: 'video/quicktime' }) }),
      'user-1',
      'log-test',
      0,
    );
    expect(result.success).toBe(true);
    expect(vi.mocked(createTumblrPost).mock.calls[0][0]).toMatchObject({
      blogIdentifier: 'blog-uuid-1',
      blogName: 'alpha',
      media: { contentType: 'video/quicktime', filename: 'clip.mov' },
    });
  });

  it('fails fast instead of falling back to the provider account id when blog metadata is absent', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue(stored({ metadata: {} }));
    const result = await handleTumblrUpload(formData(), 'user-1', 'log-test', 0);
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'token_expired' });
    expect(String(result.results[0].error)).toContain('missing its blog identifier');
    expect(createTumblrPost).not.toHaveBeenCalled();
  });

  it('fails fast when the stored blog name is not a valid hostname label', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue(stored({ metadata: { blogIdentifier: 'blog-uuid-1', blogName: 'not a name' } }));
    const result = await handleTumblrUpload(formData(), 'user-1', 'log-test', 0);
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'token_expired' });
    expect(String(result.results[0].error)).toContain('valid blog name');
    expect(createTumblrPost).not.toHaveBeenCalled();
  });

  it.each([
    ['no blog', { ids: [] as string[] }, 'At least one Tumblr blog is required'],
    ['missing media', { file: null }, 'image (JPEG/PNG) or video (MP4/MOV)'],
    ['unsupported media type', { file: new File(['x'], 'a.gif', { type: 'image/gif' }) }, 'JPEG/PNG image or an MP4/MOV video'],
    ['text over the limit', { caption: 'a'.repeat(4097) }, '4096-character'],
  ])('rejects %s before calling Tumblr', async (_label, overrides, message) => {
    const result = await handleTumblrUpload(formData(overrides), 'user-1', 'log-test', 0);
    expect(result.success).toBe(false);
    expect(result.results[0].error).toContain(message);
    expect(result.results[0].errorCode).toBe('content_rejected');
    expect(createTumblrPost).not.toHaveBeenCalled();
  });

  it('rejects a file over the image cap without uploading', async () => {
    const oversized = new File([PNG], 'big.png', { type: 'image/png' });
    Object.defineProperty(oversized, 'size', { value: 8 * 1024 * 1024 + 1 });
    const result = await handleTumblrUpload(formData({ file: oversized }), 'user-1', 'log-test', 0);
    expect(result.results[0]).toMatchObject({ errorCode: 'content_rejected' });
    expect(String(result.results[0].error)).toContain('8 MB');
    expect(createTumblrPost).not.toHaveBeenCalled();
  });

  it('refreshes once and retries after a reactive 401', async () => {
    vi.mocked(createTumblrPost)
      .mockRejectedValueOnce(new TumblrError('unauthorized', 'Tumblr rejected the credentials', 401))
      .mockResolvedValueOnce({ id: '55', url: 'https://alpha.tumblr.com/post/55' });
    vi.mocked(refreshAccountTokenNow).mockResolvedValue('refreshed');
    vi.mocked(getFreshSocialAccountTokens)
      .mockResolvedValueOnce(stored({ token: 'still-old' }))
      .mockResolvedValueOnce(stored({ token: 'refreshed-access' }));

    const result = await handleTumblrUpload(formData(), 'user-1', 'log-test', 0);

    expect(result.success).toBe(true);
    expect(refreshAccountTokenNow).toHaveBeenCalledWith('row-1');
    expect(createTumblrPost).toHaveBeenCalledTimes(2);
    expect(vi.mocked(createTumblrPost).mock.calls[0][0].accessToken).toBe('still-old');
    expect(vi.mocked(createTumblrPost).mock.calls[1][0].accessToken).toBe('refreshed-access');
  });

  it('does not retry a second 401 after refreshing and flags the account for reconnect', async () => {
    vi.mocked(createTumblrPost).mockRejectedValue(new TumblrError('unauthorized', 'Still rejected', 401));
    vi.mocked(refreshAccountTokenNow).mockResolvedValue('refreshed');
    vi.mocked(getFreshSocialAccountTokens)
      .mockResolvedValueOnce(stored({ token: 'old-access' }))
      .mockResolvedValueOnce(stored({ token: 'refreshed-access' }));

    const result = await handleTumblrUpload(formData(), 'user-1', 'log-test', 0);

    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'token_expired' });
    expect(createTumblrPost).toHaveBeenCalledTimes(2);
    expect(reportAccountUnauthorized).toHaveBeenCalledWith('tumblr', 'blog-uuid-1', 'user-1', expect.any(TumblrError));
  });

  it('treats a refresh that yields the same access token as transient and does not retry', async () => {
    vi.mocked(createTumblrPost).mockRejectedValue(new TumblrError('unauthorized', 'Rejected', 401));
    vi.mocked(refreshAccountTokenNow).mockResolvedValue('skipped');
    vi.mocked(getFreshSocialAccountTokens).mockResolvedValue(stored({ token: TOKEN }));

    const result = await handleTumblrUpload(formData(), 'user-1', 'log-test', 0);

    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'transient' });
    expect(createTumblrPost).toHaveBeenCalledTimes(1);
  });

  it('treats a failed refresh as transient and never as a reconnect', async () => {
    vi.mocked(createTumblrPost).mockRejectedValue(new TumblrError('unauthorized', 'Rejected', 401));
    vi.mocked(refreshAccountTokenNow).mockResolvedValue('failed');

    const result = await handleTumblrUpload(formData(), 'user-1', 'log-test', 0);

    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'transient' });
    expect(createTumblrPost).toHaveBeenCalledTimes(1);
  });

  it('keeps the unauthorized error when the refresh token is rejected', async () => {
    vi.mocked(createTumblrPost).mockRejectedValue(new TumblrError('unauthorized', 'Rejected', 401));
    vi.mocked(refreshAccountTokenNow).mockResolvedValue('unauthorized');

    const result = await handleTumblrUpload(formData(), 'user-1', 'log-test', 0);

    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'token_expired' });
    expect(createTumblrPost).toHaveBeenCalledTimes(1);
  });

  it('maps 429, 422 and ambiguous 504 errors to the right outcome codes with scrubbed detail', async () => {
    const cases = [
      [new TumblrError('rate_limited', 'Tumblr rate limit reached', 429, { retryAfterSeconds: 60, detail: 'slow down' }), 'upload_limit', 'slow down'],
      [new TumblrError('content_rejected', 'Tumblr rejected the post content', 422, { detail: 'bad media' }), 'content_rejected', 'bad media'],
      [new TumblrError('publish_unknown', 'Tumblr timed out while creating the post', 504), 'publish_unknown', undefined],
      [new TumblrError('api_error', 'Tumblr returned an HTML page', 403), 'publish_rejected', undefined],
    ] as const;
    for (const [error, errorCode, detail] of cases) {
      vi.mocked(createTumblrPost).mockRejectedValueOnce(error);
      const result = await handleTumblrUpload(formData(), 'user-1', 'log-test', 0);
      expect(result.results[0]).toMatchObject({ success: false, errorCode });
      if (detail === undefined) expect(result.results[0].detail).toBeUndefined();
      else expect(result.results[0].detail).toBe(detail);
      if (errorCode === 'upload_limit') expect(result.results[0].retryAfterSeconds).toBe(60);
    }
  });

  it('keeps publishing remaining blogs after one blog fails', async () => {
    vi.mocked(getSocialAccountTokens)
      .mockResolvedValueOnce(stored())
      .mockResolvedValueOnce(stored());
    vi.mocked(createTumblrPost)
      .mockRejectedValueOnce(new TumblrError('content_rejected', 'Rejected', 422))
      .mockResolvedValueOnce({ id: '2', url: 'https://alpha.tumblr.com/post/2' });
    const result = await handleTumblrUpload(formData({ ids: ['blog-uuid-1', 'blog-uuid-2'] }), 'user-1', 'log-test', 0);
    expect(result.success).toBe(true);
    expect(result.results.map((entry) => entry.success)).toEqual([false, true]);
    expect(touchSocialAccount).toHaveBeenCalledTimes(1);
  });

  it('reports a missing access token as an expired credential', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue(stored({ token: '' }));
    vi.mocked(getFreshSocialAccountTokens).mockResolvedValue(stored({ token: '' }));
    const result = await handleTumblrUpload(formData(), 'user-1', 'log-test', 0);
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'token_expired' });
    expect(createTumblrPost).not.toHaveBeenCalled();
  });
});
