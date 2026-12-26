import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  getFreshSocialAccountTokens: vi.fn(),
  getSocialAccountTokens: vi.fn(),
  touchSocialAccount: vi.fn(async () => undefined),
  refreshAccountTokenNow: vi.fn(),
  createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service' })),
  markAccountNeedsReconnect: vi.fn(async () => undefined),
  notifyAccountBreak: vi.fn(async () => undefined),
  trackApiEvent: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/upload/fresh-token', () => ({
  getFreshSocialAccountTokens: h.getFreshSocialAccountTokens,
}));
vi.mock('@/lib/social-token-refresh-deps', () => ({
  refreshAccountTokenNow: h.refreshAccountTokenNow,
}));
vi.mock('@/lib/social-accounts', () => ({
  getSocialAccountTokens: h.getSocialAccountTokens,
  touchSocialAccount: h.touchSocialAccount,
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: h.createSupabaseServiceClient,
}));
vi.mock('@/lib/account-needs-reconnect', () => ({
  markAccountNeedsReconnect: h.markAccountNeedsReconnect,
}));
vi.mock('@/lib/owner-alert-mail', () => ({ notifyAccountBreak: h.notifyAccountBreak }));
vi.mock('@/lib/analytics', () => ({
  trackApiEvent: h.trackApiEvent,
  PUBLISH_ACCOUNT_UNAUTHORIZED_EVENT: 'publish_account_unauthorized',
}));
vi.mock('@/lib/after-response', () => ({
  runAfterResponse: vi.fn(async (_name: string, task: () => Promise<unknown>) => task()),
}));
vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { handleBloggerUpload } from '@/lib/upload/blogger-handler';
import { BLOGGER_SCOPE } from '@/lib/blogger';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

const USER_ID = 'user-1';
const BLOG_ID = '101';
const POST = {
  kind: 'blogger#post',
  id: 'post-42',
  url: 'https://myblog.blogspot.com/2026/12/hello.html',
  selfLink: 'https://www.googleapis.com/blogger/v3/blogs/101/posts/post-42',
  title: 'Hello & welcome',
  content: '<p>Body</p>',
};

function json(body: unknown, status = 201): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function formData(
  overrides: { title?: string | null; description?: string | null; ids?: string[]; media?: File | null } = {},
): FormData {
  const fd = new FormData();
  const title = overrides.title === undefined ? 'Hello & welcome' : overrides.title;
  if (title !== null) fd.append('title', title);
  const description = overrides.description === undefined ? 'First line\n\nSecond <paragraph>' : overrides.description;
  if (description !== null) fd.append('description', description);
  const ids = overrides.ids === undefined ? [BLOG_ID] : overrides.ids;
  for (const id of ids) fd.append('bloggerAccountIds', id);
  if (overrides.media !== undefined && overrides.media !== null) fd.append('video', overrides.media);
  return fd;
}

function freshTokens(accessToken = 'bg-access') {
  return {
    tokens: {
      access_token: accessToken,
      refresh_token: 'bg-refresh',
      token_type: 'Bearer',
      scope: BLOGGER_SCOPE,
      expiry_date: Date.now() + 3600 * 1000,
    },
    account: { id: 'row-1' } as never,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockFetch.mockReset();
  h.getFreshSocialAccountTokens.mockResolvedValue(freshTokens());
  h.getSocialAccountTokens.mockResolvedValue(freshTokens('bg-access-after-refresh'));
  h.refreshAccountTokenNow.mockResolvedValue('refreshed');
  mockFetch.mockResolvedValue(json(POST));
});

describe('handleBloggerUpload entry validation', () => {
  it.each([
    ['no blog selected', { ids: [] }, 'At least one Blogger blog is required'],
    ['blank title', { title: '   ' }, 'A title is required for Blogger posts'],
    ['missing title', { title: null }, 'A title is required for Blogger posts'],
    ['blank description', { description: '  ' }, 'A description is required for Blogger posts'],
    ['missing description', { description: null }, 'A description is required for Blogger posts'],
  ])('rejects %s with content_rejected before any network call', async (_label, overrides, message) => {
    const result = await handleBloggerUpload(formData(overrides), USER_ID);
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'content_rejected' });
    expect(result.results[0]?.error).toContain(message);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('rejects any media file at entry because Blogger is text only', async () => {
    const result = await handleBloggerUpload(
      formData({ media: new File(['bytes'], 'clip.mp4', { type: 'video/mp4' }) }),
      USER_ID,
    );
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({
      success: false,
      errorCode: 'content_rejected',
      error: expect.stringContaining('text only'),
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe('handleBloggerUpload publishing', () => {
  it('publishes escaped HTML with the stored token and records the public permalink', async () => {
    const result = await handleBloggerUpload(formData({ title: '  Hello & welcome  ' }), USER_ID);
    expect(result).toEqual({
      success: true,
      results: [
        {
          accountId: BLOG_ID,
          success: true,
          postId: 'post-42',
          permalink: POST.url,
          videoUrl: POST.url,
        },
      ],
    });
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://www.googleapis.com/blogger/v3/blogs/101/posts');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      title: 'Hello & welcome',
      content: '<p>First line</p>\n<p>Second &lt;paragraph&gt;</p>',
    });
    expect(h.touchSocialAccount).toHaveBeenCalledWith(expect.anything(), USER_ID, 'blogger', BLOG_ID);
  });

  it('omits videoUrl when Blogger returns no selfLink', async () => {
    mockFetch.mockResolvedValueOnce(json({ ...POST, selfLink: undefined }));
    const result = await handleBloggerUpload(formData(), USER_ID);
    expect(result.results[0]).toEqual({
      accountId: BLOG_ID,
      success: true,
      postId: 'post-42',
      permalink: POST.url,
    });
  });

  it('refreshes once on 401 and retries the publish exactly once with the new token', async () => {
    mockFetch
      .mockResolvedValueOnce(json({ error: { code: 401, message: 'Invalid Credentials' } }, 401))
      .mockResolvedValueOnce(json(POST));
    const result = await handleBloggerUpload(formData(), USER_ID);
    expect(result.success).toBe(true);
    expect(h.refreshAccountTokenNow).toHaveBeenCalledTimes(1);
    expect(h.refreshAccountTokenNow).toHaveBeenCalledWith('row-1');
    expect(h.getSocialAccountTokens).toHaveBeenCalledWith(expect.anything(), USER_ID, 'blogger', BLOG_ID);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    const secondHeaders = (mockFetch.mock.calls[1]?.[1] as RequestInit).headers as Record<string, string>;
    expect(secondHeaders.Authorization).toBe('Bearer bg-access-after-refresh');
  });

  it('does not retry a second time when the forced refresh then fails authorization', async () => {
    mockFetch
      .mockResolvedValueOnce(json({ error: { code: 401, message: 'Invalid Credentials' } }, 401))
      .mockResolvedValueOnce(json({ error: { code: 401, message: 'Invalid Credentials' } }, 401));
    const result = await handleBloggerUpload(formData(), USER_ID);
    expect(result.success).toBe(false);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(h.refreshAccountTokenNow).toHaveBeenCalledTimes(1);
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'token_expired' });
  });

  it('retries once with the stored token when a concurrent refresh changed the row', async () => {
    mockFetch
      .mockResolvedValueOnce(json({ error: { code: 401, message: 'Invalid Credentials' } }, 401))
      .mockResolvedValueOnce(json(POST));
    h.refreshAccountTokenNow.mockResolvedValueOnce('row_changed');
    const result = await handleBloggerUpload(formData(), USER_ID);
    expect(result.success).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(h.getSocialAccountTokens).toHaveBeenCalledWith(expect.anything(), USER_ID, 'blogger', BLOG_ID);
  });

  it.each([
    ['unauthorized', 'token_expired'],
    ['skipped', 'token_expired'],
    ['failed', 'transient'],
  ] as const)('maps forced refresh result %s to %s without retrying the publish', async (refreshed, code) => {
    mockFetch.mockResolvedValueOnce(json({ error: { code: 401, message: 'Invalid Credentials' } }, 401));
    h.refreshAccountTokenNow.mockResolvedValueOnce(refreshed);
    const result = await handleBloggerUpload(formData(), USER_ID);
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({ accountId: BLOG_ID, success: false, errorCode: code });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the published post successful when last_used_at bookkeeping fails', async () => {
    h.touchSocialAccount.mockRejectedValueOnce(new Error('db down'));
    const result = await handleBloggerUpload(formData(), USER_ID);
    expect(result.success).toBe(true);
    expect(result.results[0]).toMatchObject({
      accountId: BLOG_ID,
      success: true,
      postId: 'post-42',
      permalink: POST.url,
    });
  });

  it('returns token_missing when no stored access token exists', async () => {
    h.getFreshSocialAccountTokens.mockResolvedValueOnce(freshTokens(''));
    const result = await handleBloggerUpload(formData(), USER_ID);
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'token_missing' });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('returns token_missing when the refreshed account has no stored access token', async () => {
    mockFetch.mockResolvedValueOnce(json({ error: { code: 401, message: 'Invalid Credentials' } }, 401));
    h.getSocialAccountTokens.mockResolvedValueOnce(freshTokens(''));
    const result = await handleBloggerUpload(formData(), USER_ID);
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'token_missing' });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      '403 quota',
      { status: 403, body: { error: { code: 403, message: 'quota', errors: [{ reason: 'dailyLimitExceeded' }] } } },
      'upload_limit',
      { retryAfterSeconds: 60, headers: { 'retry-after': '60' } },
    ],
    [
      '403 rate limit',
      { status: 403, body: { error: { code: 403, message: 'rate', errors: [{ reason: 'rateLimitExceeded' }] } } },
      'upload_limit',
      {},
    ],
    [
      '403 permission',
      { status: 403, body: { error: { code: 403, message: 'denied', errors: [{ reason: 'insufficientPermissions' }] } } },
      'insufficient_scopes',
      {},
    ],
    [
      '403 suspended',
      { status: 403, body: { error: { code: 403, message: 'suspended', errors: [{ reason: 'accountSuspended' }] } } },
      'account_suspended',
      {},
    ],
    ['404 blog', { status: 404, body: { error: { code: 404, message: 'Not Found' } } }, 'disconnected', {}],
    ['429', { status: 429, body: { error: { message: 'slow' } } }, 'upload_limit', { retryAfterSeconds: 15, headers: { 'retry-after': '15' } }],
    ['400 content', { status: 400, body: { error: { code: 400, message: 'bad', errors: [{ reason: 'invalid' }] } } }, 'content_rejected', {}],
    ['500 ambiguous', { status: 500, body: { error: { code: 500, message: 'backend' } } }, 'publish_unknown', {}],
  ] as const)('classifies %s as %s carrying user-safe metadata', async (_label, response, code, extra) => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify(response.body), {
        status: response.status,
        headers: { 'content-type': 'application/json', ...('headers' in extra ? extra.headers : {}) },
      }),
    );
    const result = await handleBloggerUpload(formData(), USER_ID);
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({ success: false, errorCode: code });
    if ('retryAfterSeconds' in extra) expect(result.results[0]?.retryAfterSeconds).toBe(extra.retryAfterSeconds);
  });

  it('maps an ambiguous publish timeout to publish_unknown without retrying', async () => {
    mockFetch.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));
    const result = await handleBloggerUpload(formData(), USER_ID);
    expect(result.success).toBe(false);
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'publish_unknown' });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('keeps publishing the remaining blogs and returns partial success', async () => {
    mockFetch
      .mockResolvedValueOnce(json({ error: { code: 500, message: 'backend' } }, 500))
      .mockResolvedValueOnce(json(POST));
    const result = await handleBloggerUpload(formData({ ids: ['101', '202'] }), USER_ID);
    expect(result.success).toBe(true);
    expect(result.results.map((entry) => entry.success)).toEqual([false, true]);
    expect(result.results[0]).toMatchObject({ accountId: '101', errorCode: 'publish_unknown' });
    expect(result.results[1]).toMatchObject({ accountId: '202', success: true, postId: 'post-42' });
    expect(h.touchSocialAccount).toHaveBeenCalledTimes(1);
  });
});
