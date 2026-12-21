import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/social-accounts', () => ({ getSocialAccountTokens: vi.fn(), touchSocialAccount: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })) }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/account-needs-reconnect', () => ({ markAccountNeedsReconnect: vi.fn(async () => undefined) }));
vi.mock('@/lib/owner-alert-mail', () => ({ notifyAccountBreak: vi.fn(async () => undefined) }));
vi.mock('@/lib/wordpress', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/wordpress')>();
  return {
    ...actual,
    discoverWordpressRestRoot: vi.fn(),
    uploadWordpressMedia: vi.fn(),
    createWordpressPost: vi.fn(),
  };
});

import { trackApiEvent } from '@/lib/analytics';
import { markAccountNeedsReconnect } from '@/lib/account-needs-reconnect';
import { AccountNotFoundError, WordpressError } from '@/lib/errors';
import { getSocialAccountTokens, touchSocialAccount } from '@/lib/social-accounts';
import { handleWordpressUpload } from '@/lib/upload/wordpress-handler';
import {
  createWordpressPost,
  discoverWordpressRestRoot,
  uploadWordpressMedia,
} from '@/lib/wordpress';
import { MAX_IMAGE_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/videos';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
const MP4 = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2]);
const MOV = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20, 1, 2]);

const REST_ROOT = {
  siteBase: 'https://example.com/blog',
  restUrl: 'https://example.com/blog/wp-json/',
  queryMode: false,
};

const DEFAULT_METADATA = { siteUrl: 'https://Example.com/blog/', username: 'alice' };

function formData(
  overrides: {
    ids?: string[];
    title?: string | null;
    description?: string | null;
    file?: File | null;
  } = {},
): FormData {
  const fd = new FormData();
  const file = overrides.file === undefined
    ? new File([new Uint8Array(JPEG)], 'photo.jpg', { type: 'image/jpeg' })
    : overrides.file;
  if (file !== null) fd.append('video', file);
  const title = overrides.title === undefined ? '  My "Title"  ' : overrides.title;
  if (title !== null) fd.append('title', title);
  const description = overrides.description === undefined ? '  Hello <world>  ' : overrides.description;
  if (description !== null) fd.append('description', description);
  for (const id of overrides.ids ?? ['acc-1']) fd.append('wordpressAccountIds', id);
  return fd;
}

function stored(
  metadata: Record<string, unknown> = DEFAULT_METADATA,
  password = 'abcd efgh ijkl',
): never {
  return {
    tokens: { access_token: password },
    account: { accountMetadata: metadata },
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSocialAccountTokens).mockResolvedValue(stored());
  vi.mocked(discoverWordpressRestRoot).mockResolvedValue(REST_ROOT);
  vi.mocked(uploadWordpressMedia).mockResolvedValue({
    id: '99',
    sourceUrl: 'https://example.com/wp-content/uploads/photo.jpg',
    mediaType: 'image',
  });
  vi.mocked(createWordpressPost).mockResolvedValue({
    id: '55',
    link: 'https://example.com/blog/hello-world/',
  });
});

describe('handleWordpressUpload', () => {
  it('uploads an image, sets featured_media, embeds the escaped post content and records the post link', async () => {
    const result = await handleWordpressUpload(formData(), 'user-1');
    expect(result).toEqual({
      success: true,
      results: [
        {
          accountId: 'acc-1',
          success: true,
          postId: '55',
          permalink: 'https://example.com/blog/hello-world/',
          mediaId: '99',
          videoUrl: 'https://example.com/wp-content/uploads/photo.jpg',
        },
      ],
    });
    expect(getSocialAccountTokens).toHaveBeenCalledWith(expect.anything(), 'user-1', 'wordpress', 'acc-1');
    expect(discoverWordpressRestRoot).toHaveBeenCalledWith('https://example.com/blog', expect.anything());
    expect(vi.mocked(uploadWordpressMedia).mock.calls[0][0]).toMatchObject({
      restRoot: REST_ROOT,
      username: 'alice',
      applicationPassword: 'abcdefghijkl',
      contentType: 'image/jpeg',
      kind: 'image',
      filename: 'photo.jpg',
      altText: 'My "Title"',
    });
    expect(Buffer.from(vi.mocked(uploadWordpressMedia).mock.calls[0][0].bytes).equals(JPEG)).toBe(true);
    const post = vi.mocked(createWordpressPost).mock.calls[0][0];
    expect(post).toMatchObject({
      restRoot: REST_ROOT,
      username: 'alice',
      applicationPassword: 'abcdefghijkl',
      title: 'My "Title"',
      featuredMediaId: '99',
      content:
        '<p>Hello &lt;world&gt;</p>\n' +
        '<figure class="wp-block-image"><img src="https://example.com/wp-content/uploads/photo.jpg" alt="My &quot;Title&quot;" /></figure>',
    });
    expect(touchSocialAccount).toHaveBeenCalledWith(expect.anything(), 'user-1', 'wordpress', 'acc-1');
  });

  it('still reports success when the last-used bookkeeping fails after the post is created', async () => {
    vi.mocked(touchSocialAccount).mockRejectedValueOnce(new Error('db down'));
    const response = await handleWordpressUpload(formData(), 'user-1');
    expect(response.success).toBe(true);
    expect(response.results[0]).toMatchObject({ success: true, postId: '55' });
  });

  it('publishes a PNG image through the same image path', async () => {
    await handleWordpressUpload(
      formData({ file: new File([new Uint8Array(PNG)], 'cover.png', { type: 'image/png' }) }),
      'user-1',
    );
    expect(vi.mocked(uploadWordpressMedia).mock.calls[0][0]).toMatchObject({
      contentType: 'image/png',
      kind: 'image',
      filename: 'cover.png',
    });
    expect(vi.mocked(createWordpressPost).mock.calls[0][0].featuredMediaId).toBe('99');
  });

  it.each([
    ['mp4', MP4, 'video/mp4', 'video/mp4'],
    ['mov', MOV, 'video/quicktime', 'video/quicktime'],
  ])('uploads a %s video without featured_media and embeds it from source_url', async (_name, bytes, declared, expectedType) => {
    vi.mocked(uploadWordpressMedia).mockResolvedValue({
      id: '77',
      sourceUrl: 'https://example.com/wp-content/uploads/clip.mp4?a=1&b=2',
      mediaType: 'file',
    });
    vi.mocked(createWordpressPost).mockResolvedValue({
      id: '56',
      link: 'https://example.com/blog/video-post/',
    });
    const result = await handleWordpressUpload(
      formData({
        file: new File([new Uint8Array(bytes)], 'clip', { type: declared }),
        title: 'Clip',
        description: 'Video post',
      }),
      'user-1',
    );
    expect(result.results[0]).toEqual({
      accountId: 'acc-1',
      success: true,
      postId: '56',
      permalink: 'https://example.com/blog/video-post/',
      mediaId: '77',
      videoUrl: 'https://example.com/wp-content/uploads/clip.mp4?a=1&b=2',
    });
    expect(vi.mocked(uploadWordpressMedia).mock.calls[0][0]).toMatchObject({
      contentType: expectedType,
      kind: 'video',
    });
    expect(vi.mocked(uploadWordpressMedia).mock.calls[0][0].altText).toBeUndefined();
    const post = vi.mocked(createWordpressPost).mock.calls[0][0];
    expect(post.featuredMediaId).toBeUndefined();
    expect(post.content).toBe(
      '<p>Video post</p>\n' +
        '<figure class="wp-block-video"><video controls src="https://example.com/wp-content/uploads/clip.mp4?a=1&amp;b=2"></video></figure>',
    );
  });

  it.each([
    ['no accounts', { ids: [] as string[] }, 'At least one WordPress account is required'],
    ['missing title', { title: null }, 'Title is required'],
    ['blank title', { title: '   ' }, 'Title is required'],
    ['missing description', { description: null }, 'Description is required'],
    ['blank description', { description: '   ' }, 'Description is required'],
    ['missing file', { file: null }, 'An image or video file is required'],
    ['unsupported type', { file: new File(['x'], 'a.gif', { type: 'image/gif' }) }, 'MP4 or MOV video, or a JPEG or PNG image'],
  ])('rejects %s before loading accounts', async (_name, overrides, message) => {
    const result = await handleWordpressUpload(formData(overrides), 'user-1');
    expect(result.success).toBe(false);
    expect(result.results[0].error).toContain(message);
    expect(result.results[0].errorCode).toBe('content_rejected');
    expect(getSocialAccountTokens).not.toHaveBeenCalled();
    expect(uploadWordpressMedia).not.toHaveBeenCalled();
  });

  it('rejects a file over the 200 MB product ceiling and an image over the 8 MB ceiling', async () => {
    const bigVideo = new File([new Uint8Array([1])], 'big.mp4', { type: 'video/mp4' });
    Object.defineProperty(bigVideo, 'size', { value: MAX_VIDEO_UPLOAD_BYTES + 1 });
    const videoResult = await handleWordpressUpload(formData({ file: bigVideo }), 'user-1');
    expect(videoResult.results[0]).toMatchObject({
      success: false,
      errorCode: 'content_rejected',
      error: 'File exceeds the 200 MB upload limit',
    });

    const bigImage = Buffer.concat([JPEG, Buffer.alloc(MAX_IMAGE_UPLOAD_BYTES)]);
    const imageResult = await handleWordpressUpload(
      formData({ file: new File([new Uint8Array(bigImage)], 'big.jpg', { type: 'image/jpeg' }) }),
      'user-1',
    );
    expect(imageResult.results[0]).toMatchObject({ success: false, errorCode: 'content_rejected' });
    expect(imageResult.results[0].error).toContain('8 MB');
    expect(getSocialAccountTokens).not.toHaveBeenCalled();
  });

  it('revalidates account metadata limits at publish time and allows snake_case metadata', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue(
      stored({ ...DEFAULT_METADATA, limits: { max_upload_bytes: 1024 * 1024 } }),
    );
    const overInstanceLimit = Buffer.concat([JPEG, Buffer.alloc(1024 * 1024)]);
    const result = await handleWordpressUpload(
      formData({ file: new File([new Uint8Array(overInstanceLimit)], 'photo.jpg', { type: 'image/jpeg' }) }),
      'user-1',
    );
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'content_rejected' });
    expect(result.results[0].error).toContain('image exceeds the WordPress upload limit of 1 MB');
    expect(uploadWordpressMedia).not.toHaveBeenCalled();

    vi.mocked(getSocialAccountTokens).mockResolvedValue(
      stored({ ...DEFAULT_METADATA, allowed_media_kinds: ['video'] }),
    );
    const kinds = await handleWordpressUpload(formData(), 'user-1');
    expect(kinds.results[0]).toMatchObject({ success: false, errorCode: 'content_rejected' });
    expect(kinds.results[0].error).toContain('only accepts video');
    expect(uploadWordpressMedia).not.toHaveBeenCalled();
  });

  it('flags a missing application password or username for reconnect', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValueOnce(stored(DEFAULT_METADATA, '   '));
    const missingPassword = await handleWordpressUpload(formData(), 'user-1');
    expect(missingPassword.results[0]).toMatchObject({
      accountId: 'acc-1',
      success: false,
      errorCode: 'token_missing',
    });
    expect(missingPassword.results[0].error).toContain('Application Password');
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith('user-1', 'wordpress', 'acc-1');

    vi.mocked(getSocialAccountTokens).mockResolvedValueOnce(stored({ siteUrl: 'https://example.com' }));
    const missingUser = await handleWordpressUpload(formData(), 'user-1');
    expect(missingUser.results[0]).toMatchObject({ success: false, errorCode: 'token_missing' });
    expect(missingUser.results[0].error).toContain('username');
  });

  it('maps a missing site URL to provider_unavailable', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue(stored({ username: 'alice' }));
    const result = await handleWordpressUpload(formData(), 'user-1');
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'provider_unavailable' });
    expect(result.results[0].error).toContain('no site URL');
    expect(uploadWordpressMedia).not.toHaveBeenCalled();
  });

  it('classifies WordPress failures, reporting 401 credentials for reconnect without flagging permissions', async () => {
    vi.mocked(uploadWordpressMedia).mockRejectedValueOnce(
      new WordpressError('invalid_credential', 'WordPress rejected the username or Application Password.', {
        statusCode: 401,
      }),
    );
    const rejected = await handleWordpressUpload(formData(), 'user-1');
    expect(rejected.success).toBe(false);
    expect(rejected.results[0]).toMatchObject({ success: false, errorCode: 'token_expired' });
    expect(trackApiEvent).toHaveBeenCalledWith('publish_account_unauthorized', {
      provider: 'wordpress',
      account_id: 'acc-1',
      user_id: 'user-1',
      status: 401,
    });
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith('user-1', 'wordpress', 'acc-1');

    vi.mocked(uploadWordpressMedia).mockRejectedValueOnce(
      new WordpressError('permission_denied', 'The WordPress user does not have permission for this action.', {
        statusCode: 403,
      }),
    );
    const forbidden = await handleWordpressUpload(formData(), 'user-1');
    expect(forbidden.results[0]).toMatchObject({ success: false, errorCode: 'permission_denied' });
    expect(markAccountNeedsReconnect).toHaveBeenCalledTimes(1);

    vi.mocked(discoverWordpressRestRoot).mockRejectedValueOnce(
      new WordpressError('rest_disabled', 'The WordPress REST API was not found at this site.'),
    );
    const unavailable = await handleWordpressUpload(formData(), 'user-1');
    expect(unavailable.results[0]).toMatchObject({ success: false, errorCode: 'provider_unavailable' });
  });

  it('passes Retry-After and scrubbed remote detail through a rate-limit outcome', async () => {
    vi.mocked(uploadWordpressMedia).mockRejectedValue(
      new WordpressError('rate_limited', 'WordPress is rate limiting requests. The publish will be retried.', {
        statusCode: 429,
        retryAfterSeconds: 120,
        providerCode: 'rest_rate_limited',
        detail: 'Too many requests from this site',
      }),
    );
    const result = await handleWordpressUpload(formData(), 'user-1');
    expect(result.results[0]).toMatchObject({
      success: false,
      errorCode: 'upload_limit',
      retryAfterSeconds: 120,
      detail: 'Too many requests from this site',
    });
    expect(createWordpressPost).not.toHaveBeenCalled();
  });

  it('notes when the media was uploaded before the post failed, including ambiguous publish_unknown', async () => {
    vi.mocked(createWordpressPost).mockRejectedValueOnce(
      new WordpressError('content_rejected', 'WordPress rejected the post content.', {
        statusCode: 422,
        providerCode: 'rest_invalid_param',
        detail: 'Invalid parameter(s): content',
      }),
    );
    const failedPost = await handleWordpressUpload(formData(), 'user-1');
    expect(failedPost.success).toBe(false);
    expect(failedPost.results[0]).toMatchObject({ success: false, errorCode: 'content_rejected' });
    expect(failedPost.results[0].error).toContain('WordPress media 99 was uploaded');
    expect(failedPost.results[0].detail).toContain('Invalid parameter(s): content');
    expect(failedPost.results[0].detail).toContain('WordPress media 99 was uploaded');
    expect(touchSocialAccount).not.toHaveBeenCalled();

    vi.mocked(createWordpressPost).mockRejectedValueOnce(
      new WordpressError('timeout', 'The WordPress site did not respond in time.', { ambiguous: true }),
    );
    const ambiguous = await handleWordpressUpload(formData(), 'user-1');
    expect(ambiguous.results[0]).toMatchObject({ success: false, errorCode: 'publish_unknown' });
    expect(ambiguous.results[0].error).toContain('WordPress media 99 was uploaded');
  });

  it('keeps publishing the other accounts when one fails and maps a removed account to disconnected', async () => {
    vi.mocked(getSocialAccountTokens)
      .mockRejectedValueOnce(new AccountNotFoundError('Social account not found for wordpress/acc-1'))
      .mockResolvedValueOnce(stored());
    const result = await handleWordpressUpload(formData({ ids: ['acc-1', 'acc-2'] }), 'user-1');
    expect(result.success).toBe(true);
    expect(result.results).toHaveLength(2);
    expect(result.results[0]).toMatchObject({ accountId: 'acc-1', success: false, errorCode: 'disconnected' });
    expect(result.results[1]).toMatchObject({ accountId: 'acc-2', success: true });
    expect(touchSocialAccount).toHaveBeenCalledTimes(1);
  });
});
