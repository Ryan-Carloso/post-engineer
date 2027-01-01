import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/social-accounts', () => ({ touchSocialAccount: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })) }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/pinterest-tokens', () => ({ getValidPinterestAccessToken: vi.fn(async () => 'at-1') }));
vi.mock('@/lib/pinterest', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/pinterest')>()),
  publishPinterestVideo: vi.fn(),
  publishPinterestImage: vi.fn(),
}));

import { trackApiEvent } from '@/lib/analytics';
import { PinterestError } from '@/lib/errors';
import { handlePinterestUpload } from '@/lib/upload/pinterest-handler';
import { getValidPinterestAccessToken } from '@/lib/pinterest-tokens';
import { touchSocialAccount } from '@/lib/social-accounts';
import {
  publishPinterestImage,
  publishPinterestVideo,
  PINTEREST_TITLE_MAX_CHARS,
  PINTEREST_DESCRIPTION_MAX_CHARS,
} from '@/lib/pinterest';
import { MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/videos';

const MP4_BYTES = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

function formData(
  overrides: {
    title?: string | null;
    description?: string | null;
    caption?: string | null;
    boardId?: string | null;
    video?: File | null;
    ids?: string[];
    coverImageUrl?: string | null;
  } = {},
): FormData {
  const fd = new FormData();
  const video = overrides.video === undefined ? new File([MP4_BYTES], 'clip.mp4', { type: 'video/mp4' }) : overrides.video;
  if (video !== null) fd.append('video', video);
  const title = overrides.title === undefined ? 'My pin' : overrides.title;
  if (title !== null) fd.append('title', title);
  const description = overrides.description === undefined ? 'The description' : overrides.description;
  if (description !== null) fd.append('description', description);
  const caption = overrides.caption === undefined ? null : overrides.caption;
  if (caption !== null) fd.append('caption', caption);
  const boardId = overrides.boardId === undefined ? 'board-1' : overrides.boardId;
  if (boardId !== null) fd.append('boardId', boardId);
  const coverImageUrl = overrides.coverImageUrl === undefined ? null : overrides.coverImageUrl;
  if (coverImageUrl !== null) fd.append('coverImageUrl', coverImageUrl);
  for (const id of overrides.ids ?? ['user-9']) fd.append('pinterestAccountIds', id);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getValidPinterestAccessToken).mockResolvedValue('at-1');
  vi.mocked(publishPinterestVideo).mockResolvedValue({
    pinId: '123456789',
    permalink: 'https://www.pinterest.com/pin/123456789/',
  });
});

describe('handlePinterestUpload', () => {
  it('publishes a JPEG as an image Pin with its title and description, never the video flow', async () => {
    vi.mocked(publishPinterestImage).mockResolvedValue({ pinId: '42', permalink: 'https://www.pinterest.com/pin/42/' });
    const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7])], 'p.bin', { type: 'application/octet-stream' });
    const result = await handlePinterestUpload(formData({ video: jpeg }), 'user-1');
    expect(result.success).toBe(true);
    expect(result.results[0]).toMatchObject({ accountId: 'user-9', success: true, postId: '42' });
    expect(publishPinterestVideo).not.toHaveBeenCalled();
    expect(vi.mocked(publishPinterestImage).mock.calls[0][0]).toMatchObject({
      accessToken: 'at-1', boardId: 'board-1', contentType: 'image/jpeg', title: 'My pin', description: 'The description',
    });
  });

  it('rejects an aiLabel that is not true or false before publishing anything', async () => {
    const fd = formData();
    fd.set('aiLabel', 'yes');
    const result = await handlePinterestUpload(fd, 'user-1');
    expect(result.success).toBe(false);
    expect(result.results[0].error).toContain('Invalid aiLabel');
    expect(publishPinterestVideo).not.toHaveBeenCalled();
    expect(publishPinterestImage).not.toHaveBeenCalled();
  });

  it('passes aiLabel through to the video Pin', async () => {
    const fd = formData();
    fd.set('aiLabel', 'true');
    const result = await handlePinterestUpload(fd, 'user-1');
    expect(result.success).toBe(true);
    expect(vi.mocked(publishPinterestVideo).mock.calls[0][0]).toMatchObject({ aiLabel: true });
  });

  it('passes aiLabel through to the image Pin', async () => {
    vi.mocked(publishPinterestImage).mockResolvedValue({ pinId: '42', permalink: 'https://www.pinterest.com/pin/42/' });
    const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7])], 'p.bin', { type: 'application/octet-stream' });
    const fd = formData({ video: jpeg });
    fd.set('aiLabel', 'true');
    const result = await handlePinterestUpload(fd, 'user-1');
    expect(result.success).toBe(true);
    expect(vi.mocked(publishPinterestImage).mock.calls[0][0]).toMatchObject({ aiLabel: true });
  });

  it('rejects an image over 8 MB before publishing anything', async () => {
    const big = new Uint8Array(8 * 1024 * 1024 + 1);
    big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const result = await handlePinterestUpload(formData({ video: new File([big], 'big.png', { type: 'image/png' }) }), 'user-1');
    expect(result.success).toBe(false);
    expect(result.results[0].error).toContain('8 MB');
    expect(publishPinterestImage).not.toHaveBeenCalled();
  });

  it('rejects a video over the 200 MB product limit before publishing anything', async () => {
    const big = new File([MP4_BYTES], 'clip.mp4', { type: 'video/mp4' });
    Object.defineProperty(big, 'size', { value: MAX_VIDEO_UPLOAD_BYTES + 1 });
    const result = await handlePinterestUpload(formData({ video: big }), 'user-1');
    expect(result.success).toBe(false);
    expect(result.results[0].error).toContain('200 MB');
    expect(result.results[0].errorCode).toBe('content_rejected');
    expect(publishPinterestVideo).not.toHaveBeenCalled();
  });

  it("publishes the video as a Pin on the board with the account's token and records use", async () => {
    const result = await handlePinterestUpload(formData(), 'user-1');
    expect(result).toEqual({
      success: true,
      results: [{ accountId: 'user-9', success: true, postId: '123456789', permalink: 'https://www.pinterest.com/pin/123456789/' }],
    });
    expect(getValidPinterestAccessToken).toHaveBeenCalledWith(expect.anything(), 'user-1', 'user-9');
    expect(vi.mocked(publishPinterestVideo).mock.calls[0][0]).toMatchObject({
      accessToken: 'at-1',
      boardId: 'board-1',
      title: 'My pin',
      description: 'The description',
      contentType: 'video/mp4',
    });
    expect(vi.mocked(publishPinterestVideo).mock.calls[0][0].filename).toMatch(/^pinterest_\d+_[0-9a-f]{8}\.mp4$/);
    expect(vi.mocked(publishPinterestVideo).mock.calls[0][0].video).toBeInstanceOf(File);
    expect(touchSocialAccount).toHaveBeenCalledWith(expect.anything(), 'user-1', 'pinterest', 'user-9');
  });

  it('uses the caption as the pin description when no description is sent', async () => {
    await handlePinterestUpload(formData({ description: null, caption: 'caption text' }), 'user-1');
    expect(vi.mocked(publishPinterestVideo).mock.calls[0][0]).toMatchObject({ description: 'caption text' });
  });

  it('stores a MOV upload as quicktime', async () => {
    await handlePinterestUpload(
      formData({ video: new File([MP4_BYTES], 'clip.mov', { type: 'video/quicktime' }) }),
      'user-1',
    );
    expect(vi.mocked(publishPinterestVideo).mock.calls[0][0].filename).toMatch(/\.mov$/);
    expect(vi.mocked(publishPinterestVideo).mock.calls[0][0].contentType).toBe('video/quicktime');
  });

  it('passes a cover image URL through', async () => {
    await handlePinterestUpload(formData({ coverImageUrl: 'https://cdn.example/frame.jpg' }), 'user-1');
    expect(vi.mocked(publishPinterestVideo).mock.calls[0][0]).toMatchObject({ coverImageUrl: 'https://cdn.example/frame.jpg' });
  });

  it.each([
    ['no account', { ids: [] as string[] }, 'At least one Pinterest account ID'],
    ['missing boardId', { boardId: null }, 'board is required'],
    ['blank boardId', { boardId: '   ' }, 'board is required'],
    ['missing title', { title: null }, 'title is required'],
    ['blank title', { title: '   ' }, 'title is required'],
    ['missing description', { description: null }, 'description is required'],
    ['blank description', { description: '   ' }, 'description is required'],
    ['over-long title', { title: 'a'.repeat(PINTEREST_TITLE_MAX_CHARS + 1) }, '100-character'],
    ['over-long description', { description: 'a'.repeat(PINTEREST_DESCRIPTION_MAX_CHARS + 1) }, '800-character'],
    ['over-long caption', { description: null, caption: 'a'.repeat(PINTEREST_DESCRIPTION_MAX_CHARS + 1) }, '800-character'],
    ['missing video', { video: null }, 'A video or image file is required'],
    ['non-video bytes', { video: new File(['not a video!'], 'x.mp4', { type: 'video/mp4' }) }, 'MP4 or MOV'],
  ])('rejects %s before publishing anything', async (_name, overrides, message) => {
    const result = await handlePinterestUpload(formData(overrides), 'user-1');
    expect(result.success).toBe(false);
    expect(result.results[0].error).toContain(message);
    expect(result.results[0].errorCode).toBe('content_rejected');
    expect(publishPinterestVideo).not.toHaveBeenCalled();
  });

  it('accepts a title and a description exactly at the limits', async () => {
    const result = await handlePinterestUpload(
      formData({ title: 'a'.repeat(PINTEREST_TITLE_MAX_CHARS), description: 'a'.repeat(PINTEREST_DESCRIPTION_MAX_CHARS) }),
      'user-1',
    );
    expect(result.success).toBe(true);
  });

  it('emits publish_account_unauthorized when Pinterest rejects the token with 401', async () => {
    vi.mocked(publishPinterestVideo).mockRejectedValueOnce(
      new PinterestError('PINTEREST_PUBLISH_FAILED: Invalid access token', 401),
    );
    const result = await handlePinterestUpload(formData(), 'user-1');
    expect(result.results[0]).toEqual({ accountId: 'user-9', success: false, error: 'PINTEREST_PUBLISH_FAILED: Invalid access token', errorCode: 'token_expired' });
    expect(trackApiEvent).toHaveBeenCalledWith('publish_account_unauthorized', {
      provider: 'pinterest',
      account_id: 'user-9',
      user_id: 'user-1',
      status: 401,
    });
  });

  it('reports the Trial access refusal as its own code and keeps what Pinterest said', async () => {
    const said = 'Apps with Trial access may not create Pins in production https://api.pinterest.com - use API Sandbox https://api-sandbox.pinterest.com instead.';
    vi.mocked(publishPinterestVideo).mockRejectedValueOnce(
      new PinterestError(`PINTEREST_PUBLISH_FAILED: 29: ${said}`, 403, { apiCode: 29, detail: said }),
    );
    const result = await handlePinterestUpload(formData(), 'user-1');
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'provider_app_trial', detail: said });
  });

  it('keeps another refusal with code 29 out of the Trial access notice', async () => {
    const said = 'You are not permitted to access that resource.';
    vi.mocked(publishPinterestVideo).mockRejectedValueOnce(
      new PinterestError(`PINTEREST_PUBLISH_FAILED: 29: ${said}`, 403, { apiCode: 29, detail: said }),
    );
    const result = await handlePinterestUpload(formData(), 'user-1');
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'publish_rejected', detail: said });
  });

  it('does not emit publish_account_unauthorized when the Pinterest failure is not a 401', async () => {
    vi.mocked(publishPinterestVideo).mockRejectedValueOnce(new PinterestError('PINTEREST_PUBLISH_FAILED: boom', 500));
    await handlePinterestUpload(formData(), 'user-1');
    expect(trackApiEvent).not.toHaveBeenCalled();
  });

  it('keeps going after one account fails and is a success if any landed', async () => {
    vi.mocked(publishPinterestVideo).mockRejectedValueOnce(new Error('PINTEREST_PUBLISH_FAILED: boom'));
    const result = await handlePinterestUpload(formData({ ids: ['a-1', 'a-2'] }), 'user-1');
    expect(result.success).toBe(true);
    expect(result.results.map((entry) => entry.success)).toEqual([false, true]);
    expect(result.results[0].error).toBe('PINTEREST_PUBLISH_FAILED: boom');
    expect(result.results[0].errorCode).toBe('transient');
    expect(touchSocialAccount).toHaveBeenCalledTimes(1);
  });

  it('fails as a whole when every account fails, and a non-Error throw stays generic', async () => {
    vi.mocked(getValidPinterestAccessToken).mockRejectedValue('not an error');
    const result = await handlePinterestUpload(formData(), 'user-1');
    expect(result).toEqual({ success: false, results: [{ accountId: 'user-9', success: false, error: 'Unknown error', errorCode: 'transient' }] });
  });
});
