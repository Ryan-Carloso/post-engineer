import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/social-accounts', () => ({ getSocialAccountTokens: vi.fn(), touchSocialAccount: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })) }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/account-needs-reconnect', () => ({ markAccountNeedsReconnect: vi.fn(async () => undefined) }));
vi.mock('@/lib/owner-alert-mail', () => ({ notifyAccountBreak: vi.fn(async () => undefined) }));
vi.mock('@/lib/hashnode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/hashnode')>()),
  createHashnodePost: vi.fn(),
}));

import { trackApiEvent } from '@/lib/analytics';
import { markAccountNeedsReconnect } from '@/lib/account-needs-reconnect';
import { HashnodeError } from '@/lib/errors';
import { handleHashnodeUpload } from '@/lib/upload/hashnode-handler';
import { logger } from '@/lib/logger';
import { getSocialAccountTokens, touchSocialAccount } from '@/lib/social-accounts';
import { createHashnodePost } from '@/lib/hashnode';
import { HASHNODE_CONTENT_MAX_CHARS, HASHNODE_IMAGE_MAX_BYTES, HASHNODE_TITLE_MAX_CHARS } from '@/lib/hashnode-limits';

const PAT = 'hn_pat_supersecret_token_123';
const USER_ID = 'user-1';
const PUBLICATION_ID = '6612a1b2c3d4e5f60718293a';
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const GIF_BYTES = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2, 3]);
const MP4_BYTES = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

interface FormOverrides {
  title?: string | null;
  content?: string | null;
  contentField?: 'description' | 'caption' | 'contentMarkdown';
  file?: File | null;
  field?: 'image' | 'video' | 'file';
  ids?: string[];
  contentType?: string;
  bytes?: Uint8Array<ArrayBuffer>;
}

function formData(overrides: FormOverrides = {}): FormData {
  const fd = new FormData();
  const title = overrides.title === undefined ? 'Hello world' : overrides.title;
  if (title !== null) fd.append('title', title);
  const content = overrides.content === undefined ? 'Plain **body** [link](https://evil.test)' : overrides.content;
  if (content !== null) fd.append(overrides.contentField ?? 'description', content);
  const file = overrides.file === undefined
    ? new File([new Uint8Array(overrides.bytes ?? PNG_BYTES)], 'cover.png', { type: overrides.contentType ?? 'image/png' })
    : overrides.file;
  if (file !== null) fd.append(overrides.field ?? 'image', file);
  for (const id of overrides.ids ?? [PUBLICATION_ID]) fd.append('hashnodeAccountIds', id);
  return fd;
}

function stored(metadata: Record<string, unknown> = { url: 'https://blog.alice.dev', host: 'blog.alice.dev' }, token = PAT): never {
  return { tokens: { access_token: token }, account: { accountMetadata: metadata } } as never;
}

function runUpload(fd: FormData, signal?: AbortSignal) {
  return handleHashnodeUpload(fd, USER_ID, 'log-1', 0, signal);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSocialAccountTokens).mockResolvedValue(stored());
  vi.mocked(createHashnodePost).mockResolvedValue({
    id: 'post-1',
    slug: 'hello-world',
    url: 'https://blog.alice.dev/hello-world',
  });
});

describe('handleHashnodeUpload', () => {
  it('publishes with the stored PAT, publication metadata and cover image, returning the permalink', async () => {
    const result = await runUpload(
      formData({ title: '  Hello world  ', content: '  Plain body  ' }),
    );
    expect(result).toEqual({
      success: true,
      results: [
        {
          accountId: PUBLICATION_ID,
          success: true,
          postId: 'post-1',
          permalink: 'https://blog.alice.dev/hello-world',
        },
      ],
    });
    expect(getSocialAccountTokens).toHaveBeenCalledWith(expect.anything(), USER_ID, 'hashnode', PUBLICATION_ID);
    expect(vi.mocked(createHashnodePost).mock.calls[0]?.[0]).toMatchObject({
      pat: PAT,
      publicationId: PUBLICATION_ID,
      publicationUrl: 'https://blog.alice.dev',
      publicationHost: 'blog.alice.dev',
      title: 'Hello world',
      content: 'Plain body',
      coverImage: { contentType: 'image/png', bytes: expect.any(Uint8Array) },
    });
    expect(touchSocialAccount).toHaveBeenCalledWith(expect.anything(), USER_ID, 'hashnode', PUBLICATION_ID);
  });

  it('still reports success when the last-used bookkeeping fails after the post is created', async () => {
    vi.mocked(touchSocialAccount).mockRejectedValueOnce(new Error('db down'));
    const result = await runUpload(formData());
    expect(result.success).toBe(true);
    expect(result.results[0]).toMatchObject({
      success: true,
      postId: 'post-1',
      permalink: 'https://blog.alice.dev/hello-world',
    });
    expect(logger.warn).toHaveBeenCalledWith(
      '[publish-hashnode] last_used_at touch failed after publishing',
      { account_id: PUBLICATION_ID, error: expect.any(Error) },
    );
    expect(markAccountNeedsReconnect).not.toHaveBeenCalled();
  });

  it('accepts a JPEG in the image field and content from the caption field', async () => {
    const result = await runUpload(
      formData({
        file: new File([new Uint8Array(JPEG_BYTES)], 'cover.jpg', { type: 'image/jpeg' }),
        contentField: 'caption',
        content: 'Caption body',
      }),
    );
    expect(result.success).toBe(true);
    expect(vi.mocked(createHashnodePost).mock.calls[0]?.[0].coverImage?.contentType).toBe('image/jpeg');
    expect(vi.mocked(createHashnodePost).mock.calls[0]?.[0].content).toBe('Caption body');
  });

  it('hands the invocation abort signal to the publish call', async () => {
    const controller = new AbortController();
    await runUpload(formData(), controller.signal);
    expect(vi.mocked(createHashnodePost).mock.calls[0]?.[0].signal).toBe(controller.signal);
  });

  it.each([
    ['no publication', { ids: [] as string[] }, 'At least one Hashnode publication'],
    ['missing title', { title: null }, 'non-empty title'],
    ['blank title', { title: '   ' }, 'non-empty title'],
    ['over-long title', { title: 'x'.repeat(HASHNODE_TITLE_MAX_CHARS + 1) }, '250-character'],
    ['missing body', { content: null }, 'non-empty body'],
    ['blank body', { content: '   ' }, 'non-empty body'],
    ['over-long body', { content: 'x'.repeat(HASHNODE_CONTENT_MAX_CHARS + 1) }, '100000-character'],
    ['body over limit after escaping', { content: '<'.repeat(HASHNODE_CONTENT_MAX_CHARS / 2) }, '100000-character'],
    ['missing cover', { file: null }, 'JPEG or PNG cover image'],
    ['gif cover', { file: new File([new Uint8Array(GIF_BYTES)], 'a.gif', { type: 'image/gif' }) }, 'JPEG or PNG'],
    ['non-image bytes', { file: new File(['not an image'], 'a.png', { type: 'image/png' }) }, 'JPEG or PNG'],
  ])('rejects %s at entry before calling Hashnode', async (_name, overrides, message) => {
    const result = await runUpload(formData(overrides));
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({
      accountId: '',
      success: false,
      errorCode: 'content_rejected',
    });
    expect(result.results[0]?.error).toContain(message);
    expect(createHashnodePost).not.toHaveBeenCalled();
    expect(getSocialAccountTokens).not.toHaveBeenCalled();
  });

  it('rejects video files at entry without reading or publishing them', async () => {
    const video = new File([new Uint8Array(MP4_BYTES)], 'clip.mp4', { type: 'video/mp4' });
    const arrayBuffer = vi.spyOn(video, 'arrayBuffer');
    const result = await runUpload(formData({ field: 'video', file: video }));
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'content_rejected' });
    expect(result.results[0]?.error).toMatch(/Video is not supported|JPEG or PNG/);
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(createHashnodePost).not.toHaveBeenCalled();
  });

  it('rejects a cover image over 8 MB before reading its bytes', async () => {
    const big = new File([new Uint8Array(PNG_BYTES)], 'big.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: HASHNODE_IMAGE_MAX_BYTES + 1 });
    const arrayBuffer = vi.spyOn(big, 'arrayBuffer');
    const result = await runUpload(formData({ file: big }));
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'content_rejected' });
    expect(result.results[0]?.error).toContain('8 MB');
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(createHashnodePost).not.toHaveBeenCalled();
  });

  it('flags a missing stored PAT for reconnect without calling Hashnode', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue(stored({}, ''));
    const result = await runUpload(formData());
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({ accountId: PUBLICATION_ID, errorCode: 'token_missing' });
    expect(result.results[0]?.error).toContain('Personal Access Token');
    expect(createHashnodePost).not.toHaveBeenCalled();
    expect(trackApiEvent).not.toHaveBeenCalled();
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith(USER_ID, 'hashnode', PUBLICATION_ID);
  });

  it('maps a Pro plan FORBIDDEN error to provider_plan_required without reconnect or raw text in error', async () => {
    vi.mocked(createHashnodePost).mockRejectedValue(
      new HashnodeError(
        'plan_required',
        'This Hashnode publication does not have an active Hashnode Pro plan. Activate Pro on the publication and try again.',
        200,
        { detail: 'FORBIDDEN: Publication does not have an active Pro plan' },
      ),
    );
    const result = await runUpload(formData());
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({
      accountId: PUBLICATION_ID,
      errorCode: 'provider_plan_required',
      detail: 'FORBIDDEN: Publication does not have an active Pro plan',
    });
    expect(result.results[0]?.error).not.toContain('FORBIDDEN');
    expect(trackApiEvent).not.toHaveBeenCalled();
    expect(markAccountNeedsReconnect).not.toHaveBeenCalled();
  });

  it('maps a role FORBIDDEN to publication_permission_denied and a missing publication to publication_not_found', async () => {
    vi.mocked(createHashnodePost).mockRejectedValueOnce(
      new HashnodeError('publication_permission', 'No permission to publish in this publication.', 403),
    );
    const permission = await runUpload(formData());
    expect(permission.results[0]).toMatchObject({ errorCode: 'publication_permission_denied' });
    expect(trackApiEvent).not.toHaveBeenCalled();
    vi.mocked(createHashnodePost).mockRejectedValueOnce(
      new HashnodeError('publication_not_found', 'Publication not found.', 404),
    );
    const notFound = await runUpload(formData());
    expect(notFound.results[0]).toMatchObject({ errorCode: 'publication_not_found' });
    expect(trackApiEvent).not.toHaveBeenCalled();
  });

  it('maps an unauthorized PAT to token_expired and reports reconnect', async () => {
    vi.mocked(createHashnodePost).mockRejectedValue(
      new HashnodeError('unauthorized', 'Hashnode rejected the Personal Access Token.', 401),
    );
    const result = await runUpload(formData());
    expect(result.results[0]).toMatchObject({ errorCode: 'token_expired' });
    expect(trackApiEvent).toHaveBeenCalledWith('publish_account_unauthorized', {
      provider: 'hashnode',
      account_id: PUBLICATION_ID,
      user_id: USER_ID,
      status: 401,
    });
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith(USER_ID, 'hashnode', PUBLICATION_ID);
  });

  it('keeps the ambiguous timeout as displayable publish_unknown with detail and no reconnect', async () => {
    vi.mocked(createHashnodePost).mockRejectedValue(
      new HashnodeError('publish_unknown', 'Hashnode did not confirm whether the post was published.', 504, {
        detail: 'request aborted',
      }),
    );
    const result = await runUpload(formData());
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({
      accountId: PUBLICATION_ID,
      errorCode: 'publish_unknown',
      detail: 'request aborted',
    });
    expect(trackApiEvent).not.toHaveBeenCalled();
    expect(markAccountNeedsReconnect).not.toHaveBeenCalled();
  });

  it.each([
    ['500 ambiguous', 500],
    ['408 ambiguous', 408],
    ['network ambiguous', 503],
  ] as const)('keeps %s publish failure as publish_unknown without reconnect', async (_label, status) => {
    vi.mocked(createHashnodePost).mockRejectedValue(
      new HashnodeError('publish_unknown', 'Hashnode did not confirm whether the post was published.', status, {
        detail: 'upstream error',
      }),
    );
    const result = await runUpload(formData());
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({
      accountId: PUBLICATION_ID,
      errorCode: 'publish_unknown',
      detail: 'upstream error',
    });
    expect(trackApiEvent).not.toHaveBeenCalled();
    expect(markAccountNeedsReconnect).not.toHaveBeenCalled();
  });

  it('carries Retry-After seconds on a rate limit and maps it to upload_limit', async () => {
    vi.mocked(createHashnodePost).mockRejectedValue(
      new HashnodeError('rate_limited', 'Hashnode rate-limited the request. Try again later.', 429, {
        retryAfterSeconds: 90,
      }),
    );
    const result = await runUpload(formData());
    expect(result.results[0]).toMatchObject({
      errorCode: 'upload_limit',
      retryAfterSeconds: 90,
    });
  });

  it('maps a transient error to transient and an unexpected response to publish_rejected', async () => {
    vi.mocked(createHashnodePost).mockRejectedValueOnce(
      new HashnodeError('transient', 'Hashnode is temporarily unavailable. Try again shortly.', 503),
    );
    const transient = await runUpload(formData());
    expect(transient.results[0]).toMatchObject({ errorCode: 'transient' });
    vi.mocked(createHashnodePost).mockRejectedValueOnce(
      new HashnodeError('api_error', 'Hashnode returned an unexpected response.', 502),
    );
    const rejected = await runUpload(formData());
    expect(rejected.results[0]).toMatchObject({ errorCode: 'publish_rejected' });
  });

  it('continues with the remaining publications after a failure', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue(stored());
    vi.mocked(createHashnodePost)
      .mockRejectedValueOnce(new HashnodeError('transient', 'Hashnode is temporarily unavailable.', 503))
      .mockResolvedValueOnce({ id: 'post-2', slug: 'second', url: 'https://blog.alice.dev/second' });
    const result = await runUpload(formData({ ids: ['pub-a', 'pub-b'] }));
    expect(result.success).toBe(true);
    expect(result.results).toEqual([
      { accountId: 'pub-a', success: false, error: 'Hashnode is temporarily unavailable.', errorCode: 'transient' },
      { accountId: 'pub-b', success: true, postId: 'post-2', permalink: 'https://blog.alice.dev/second' },
    ]);
  });
});
