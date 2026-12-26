import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })),
}));
vi.mock('@/lib/social-accounts', () => ({
  getSocialAccountTokens: vi.fn(),
  touchSocialAccount: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: {
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    generateLogId: vi.fn(() => 'log-1'),
  },
}));
vi.mock('@/lib/upload/account-unauthorized', () => ({
  rememberDeadCredential: vi.fn(),
  reportAccountUnauthorized: vi.fn(),
}));
vi.mock('@/lib/ghost', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ghost')>();
  return {
    ...actual,
    uploadGhostImage: vi.fn(),
    publishGhostPost: vi.fn(),
  };
});

import { GhostError } from '@/lib/errors';
import { publishGhostPost, uploadGhostImage } from '@/lib/ghost';
import { logger } from '@/lib/logger';
import { getSocialAccountTokens, touchSocialAccount } from '@/lib/social-accounts';
import { rememberDeadCredential, reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { handleGhostUpload } from '@/lib/upload/ghost-handler';
import { MAX_IMAGE_UPLOAD_BYTES } from '@/lib/upload/publish-media-file';

const OWNER = 'user-uuid-1';
const ADMIN_BASE = 'https://blog.example.com/ghost';
const KEY_ID = '0123456789abcdef01234567';
const KEY_SECRET = 'ab'.repeat(32);
const RAW_KEY = `${KEY_ID}:${KEY_SECRET}`;
const JPEG_BYTES = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46];
const MP4_BYTES = [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d];

function imageFile(bytes: number[] = JPEG_BYTES, name = 'feature.jpg', type = 'image/jpeg'): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

interface FormOptions {
  accountIds?: string[];
  title?: string | null;
  description?: string | null;
  file?: File | null;
  field?: string;
}

function formData(options: FormOptions = {}): FormData {
  const fd = new FormData();
  for (const id of options.accountIds ?? [ADMIN_BASE]) fd.append('ghostAccountIds', id);
  const title = options.title === undefined ? 'My Post' : options.title;
  if (title !== null) fd.append('title', title);
  const description = options.description === undefined ? 'Hello <world>\nsecond line' : options.description;
  if (description !== null) fd.append('description', description);
  const file = options.file === undefined ? imageFile() : options.file;
  if (file !== null) fd.append(options.field ?? 'video', file);
  return fd;
}

function stored(rawKey: string | null = RAW_KEY): never {
  return {
    tokens: rawKey === null ? {} : { access_token: rawKey },
    account: { providerAccountId: ADMIN_BASE },
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSocialAccountTokens).mockResolvedValue(stored());
  vi.mocked(uploadGhostImage).mockResolvedValue('https://blog.example.com/content/images/feature.jpg');
  vi.mocked(publishGhostPost).mockResolvedValue({ id: 'post-1', url: 'https://blog.example.com/my-post/' });
  vi.mocked(touchSocialAccount).mockResolvedValue(undefined);
});

describe('handleGhostUpload', () => {
  it('uploads the featured image and publishes the HTML post, reporting the post link', async () => {
    const result = await handleGhostUpload(formData({ title: '  My Post  ' }), OWNER);

    expect(result).toEqual({
      success: true,
      results: [
        {
          accountId: ADMIN_BASE,
          success: true,
          postId: 'post-1',
          permalink: 'https://blog.example.com/my-post/',
        },
      ],
    });
    expect(getSocialAccountTokens).toHaveBeenCalledWith(expect.anything(), OWNER, 'ghost', ADMIN_BASE);
    expect(uploadGhostImage).toHaveBeenCalledWith(
      ADMIN_BASE,
      { id: KEY_ID, secretHex: KEY_SECRET },
      expect.objectContaining({
        filename: 'feature.jpg',
        contentType: 'image/jpeg',
      }),
    );
    const uploadInput = vi.mocked(uploadGhostImage).mock.calls[0]?.[2];
    expect(Buffer.from(uploadInput?.data ?? []).subarray(0, 4)).toEqual(Buffer.from(JPEG_BYTES.slice(0, 4)));
    expect(publishGhostPost).toHaveBeenCalledWith(ADMIN_BASE, { id: KEY_ID, secretHex: KEY_SECRET }, {
      title: 'My Post',
      html: '<p>Hello &lt;world&gt;<br>second line</p>',
      featureImage: 'https://blog.example.com/content/images/feature.jpg',
    });
    expect(touchSocialAccount).toHaveBeenCalledWith(expect.anything(), OWNER, 'ghost', ADMIN_BASE);
    expect(reportAccountUnauthorized).not.toHaveBeenCalled();
    expect(rememberDeadCredential).not.toHaveBeenCalled();
  });

  it('reports success when touching the account fails after the post is published', async () => {
    const touchError = new Error('social_accounts update failed');
    vi.mocked(touchSocialAccount).mockRejectedValueOnce(touchError);

    const result = await handleGhostUpload(formData(), OWNER);

    expect(result).toEqual({
      success: true,
      results: [
        {
          accountId: ADMIN_BASE,
          success: true,
          postId: 'post-1',
          permalink: 'https://blog.example.com/my-post/',
        },
      ],
    });
    expect(logger.warn).toHaveBeenCalledWith(
      '[publish-ghost] last_used_at touch failed after publishing',
      { account_id: ADMIN_BASE, error: touchError },
    );
    expect(reportAccountUnauthorized).not.toHaveBeenCalled();
  });

  it('accepts an image sent in the image or file field and defaults the filename', async () => {
    for (const field of ['image', 'file']) {
      vi.mocked(uploadGhostImage).mockClear();
      await handleGhostUpload(formData({ field, file: imageFile(JPEG_BYTES, '', 'image/jpeg') }), OWNER);
      expect(vi.mocked(uploadGhostImage).mock.calls[0]?.[2]).toMatchObject({
        filename: 'image.jpg',
        contentType: 'image/jpeg',
      });
    }
  });

  it('rejects a video at entry with a localized image-only content error before any DB or network call', async () => {
    const result = await handleGhostUpload(
      formData({ file: imageFile(MP4_BYTES, 'clip.mp4', 'video/mp4') }),
      OWNER,
    );
    expect(result.success).toBe(false);
    expect(result.results).toEqual([
      expect.objectContaining({
        accountId: '',
        success: false,
        errorCode: 'content_rejected',
        error: expect.stringContaining('Ghost accepts images only'),
      }),
    ]);
    expect(getSocialAccountTokens).not.toHaveBeenCalled();
    expect(uploadGhostImage).not.toHaveBeenCalled();
    expect(publishGhostPost).not.toHaveBeenCalled();
  });

  it('rejects unknown bytes disguised as an image', async () => {
    const result = await handleGhostUpload(
      formData({ file: new File(['<html>not an image</html>'], 'fake.jpg', { type: 'image/jpeg' }) }),
      OWNER,
    );
    expect(result.results[0]).toMatchObject({ errorCode: 'content_rejected' });
    expect(result.results[0]?.error).toContain('images only');
    expect(uploadGhostImage).not.toHaveBeenCalled();
  });

  it.each([
    ['missing account', { accountIds: [] as string[] }, 'At least one Ghost site'],
    ['blank title', { title: '   ' }, 'A title is required'],
    ['missing title', { title: null }, 'A title is required'],
    ['blank description', { description: '  ' }, 'A description is required'],
    ['missing description', { description: null }, 'A description is required'],
    ['missing file', { file: null }, 'A featured image is required'],
  ])('rejects %s before any DB or network call', async (_name, options, message) => {
    const result = await handleGhostUpload(formData(options), OWNER);
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'content_rejected' });
    expect(result.results[0]?.error).toContain(message);
    expect(getSocialAccountTokens).not.toHaveBeenCalled();
    expect(uploadGhostImage).not.toHaveBeenCalled();
    expect(publishGhostPost).not.toHaveBeenCalled();
  });

  it('rejects an image over the 8 MB upload limit before any DB or network call', async () => {
    const file = imageFile();
    Object.defineProperty(file, 'size', { value: MAX_IMAGE_UPLOAD_BYTES + 1 });
    const result = await handleGhostUpload(formData({ file }), OWNER);
    expect(result.results[0]).toMatchObject({ errorCode: 'content_rejected' });
    expect(result.results[0]?.error).toContain('8 MB');
    expect(getSocialAccountTokens).not.toHaveBeenCalled();
  });

  it('falls back to a caption field for the description', async () => {
    const fd = formData();
    fd.delete('description');
    fd.append('caption', 'caption content');
    await handleGhostUpload(fd, OWNER);
    expect(vi.mocked(publishGhostPost).mock.calls[0]?.[2].html).toBe('<p>caption content</p>');
  });

  it('reports a missing stored key as token_missing and marks the credential dead', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue(stored(null));
    const result = await handleGhostUpload(formData(), OWNER);
    expect(result).toEqual({
      success: false,
      results: [expect.objectContaining({ accountId: ADMIN_BASE, success: false, errorCode: 'token_missing' })],
    });
    expect(rememberDeadCredential).toHaveBeenCalledWith('ghost', ADMIN_BASE, OWNER);
    expect(uploadGhostImage).not.toHaveBeenCalled();
  });

  it('reports a malformed stored key as token_expired and marks the credential dead', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue(stored('not-valid'));
    const result = await handleGhostUpload(formData(), OWNER);
    expect(result.results[0]).toMatchObject({ errorCode: 'token_expired' });
    expect(rememberDeadCredential).toHaveBeenCalledWith('ghost', ADMIN_BASE, OWNER);
    expect(uploadGhostImage).not.toHaveBeenCalled();
  });

  it.each([
    ['unauthorized', 'token_expired'],
    ['forbidden', 'insufficient_scopes'],
    ['not_found', 'invalid_site_url'],
    ['invalid_url', 'invalid_site_url'],
    ['url_not_allowed', 'invalid_site_url'],
    ['invalid_response', 'invalid_site_url'],
    ['invalid_key', 'token_expired'],
    ['content_rejected', 'content_rejected'],
    ['too_large', 'content_rejected'],
    ['rate_limited', 'upload_limit'],
    ['transient', 'transient'],
    ['timeout', 'transient'],
    ['publish_unknown', 'publish_unknown'],
  ] as const)('classifies GhostError(%s) as %s and reports the failure for owner alerts', async (ghostCode, expectedCode) => {
    const error = new GhostError(ghostCode, `Ghost failed: ${ghostCode}`, ghostCode === 'unauthorized' ? 401 : 0);
    vi.mocked(uploadGhostImage).mockRejectedValue(error);
    const result = await handleGhostUpload(formData(), OWNER);
    expect(result).toEqual({
      success: false,
      results: [
        expect.objectContaining({
          accountId: ADMIN_BASE,
          success: false,
          errorCode: expectedCode,
          error: error.message,
        }),
      ],
    });
    expect(reportAccountUnauthorized).toHaveBeenCalledWith('ghost', ADMIN_BASE, OWNER, error);
    expect(touchSocialAccount).not.toHaveBeenCalled();
  });

  it('forwards a positive Retry-After to the account failure and drops unusable values', async () => {
    vi.mocked(uploadGhostImage).mockRejectedValueOnce(
      new GhostError('rate_limited', 'Ghost rate limited the request.', 429, 180),
    );
    const limited = await handleGhostUpload(formData(), OWNER);
    expect(limited.results[0]).toMatchObject({ errorCode: 'upload_limit', retryAfterSeconds: 180 });

    vi.mocked(uploadGhostImage).mockRejectedValueOnce(
      new GhostError('rate_limited', 'Ghost rate limited the request.', 429, 0),
    );
    const invalid = await handleGhostUpload(formData(), OWNER);
    expect(invalid.results[0]).toMatchObject({ errorCode: 'upload_limit' });
    expect(invalid.results[0]).not.toHaveProperty('retryAfterSeconds');
  });

  it('forwards the invocation signal to the Ghost calls and stops after the signal aborts', async () => {
    const controller = new AbortController();
    await handleGhostUpload(formData(), OWNER, controller.signal);
    expect(vi.mocked(uploadGhostImage).mock.calls[0]?.[3]).toEqual({ signal: controller.signal });
    expect(vi.mocked(publishGhostPost).mock.calls[0]?.[3]).toEqual({ signal: controller.signal });

    vi.clearAllMocks();
    vi.mocked(getSocialAccountTokens).mockResolvedValue(stored());
    vi.mocked(uploadGhostImage).mockImplementationOnce(async () => {
      controller.abort();
      throw new GhostError('transient', 'Ghost Admin API request failed.');
    });
    const second = 'https://second.example.com/ghost';
    const result = await handleGhostUpload(formData({ accountIds: [ADMIN_BASE, second] }), OWNER, controller.signal);
    expect(result.success).toBe(false);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toMatchObject({ accountId: ADMIN_BASE, errorCode: 'transient' });
    expect(getSocialAccountTokens).toHaveBeenCalledTimes(1);
    expect(publishGhostPost).not.toHaveBeenCalled();
  });

  it('reports a publish failure with the same classification', async () => {
    vi.mocked(publishGhostPost).mockRejectedValue(new GhostError('publish_unknown', 'Ghost post creation outcome is unknown.'));
    const result = await handleGhostUpload(formData(), OWNER);
    expect(result).toEqual({
      success: false,
      results: [
        expect.objectContaining({
          accountId: ADMIN_BASE,
          success: false,
          errorCode: 'publish_unknown',
        }),
      ],
    });
    expect(reportAccountUnauthorized).toHaveBeenCalledWith(
      'ghost',
      ADMIN_BASE,
      OWNER,
      expect.objectContaining({ code: 'publish_unknown' }),
    );
  });

  it('publishes to a second Ghost site when the first fails', async () => {
    const second = 'https://second.example.com/ghost';
    vi.mocked(getSocialAccountTokens).mockImplementation(async (_supabase, _userId, _provider, accountId) => {
      if (accountId === ADMIN_BASE) return stored(null);
      return {
        tokens: { access_token: RAW_KEY },
        account: { providerAccountId: second },
      } as never;
    });
    const result = await handleGhostUpload(formData({ accountIds: [ADMIN_BASE, second] }), OWNER);
    expect(result.success).toBe(true);
    expect(result.results).toHaveLength(2);
    expect(result.results[0]).toMatchObject({ accountId: ADMIN_BASE, success: false, errorCode: 'token_missing' });
    expect(result.results[1]).toEqual({
      accountId: second,
      success: true,
      postId: 'post-1',
      permalink: 'https://blog.example.com/my-post/',
    });
    expect(uploadGhostImage).toHaveBeenCalledTimes(1);
    expect(uploadGhostImage).toHaveBeenCalledWith(second, { id: KEY_ID, secretHex: KEY_SECRET }, expect.anything());
    expect(touchSocialAccount).toHaveBeenCalledTimes(1);
    expect(touchSocialAccount).toHaveBeenCalledWith(expect.anything(), OWNER, 'ghost', second);
  });
});
