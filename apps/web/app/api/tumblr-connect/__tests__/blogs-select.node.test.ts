import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const h = vi.hoisted(() => ({
  applyRateLimit: vi.fn(),
  requireSupabaseSession: vi.fn(),
  readTumblrPendingBlogs: vi.fn(),
  readTumblrPendingSelection: vi.fn(),
  claimTumblrPendingState: vi.fn(),
  restoreTumblrPendingState: vi.fn(),
  fetchTumblrBlogInfo: vi.fn(),
  upsertSocialAccount: vi.fn(),
  reportProfileFetchFailed: vi.fn(),
  reportProfileFetched: vi.fn(),
  createSupabaseServiceClient: vi.fn(() => ({ __service: 'tumblr' })),
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: h.applyRateLimit };
});
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: h.requireSupabaseSession }));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: h.createSupabaseServiceClient,
}));
vi.mock('@/lib/logger', () => ({ logger: h.logger }));
vi.mock('@/lib/api-error-reporting', () => ({
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  resolveReportingUserId: vi.fn(),
  markApiErrorReported: vi.fn(),
  attachApiErrorProperties: vi.fn(),
}));
vi.mock('@/lib/tumblr-pending', () => ({
  readTumblrPendingBlogs: h.readTumblrPendingBlogs,
  readTumblrPendingSelection: h.readTumblrPendingSelection,
  claimTumblrPendingState: h.claimTumblrPendingState,
  restoreTumblrPendingState: h.restoreTumblrPendingState,
}));
vi.mock('@/lib/tumblr', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/tumblr')>();
  return { ...actual, fetchTumblrBlogInfo: h.fetchTumblrBlogInfo };
});
vi.mock('@/lib/social-accounts', () => ({ upsertSocialAccount: h.upsertSocialAccount }));
vi.mock('@/lib/account-profile-telemetry', () => ({
  reportProfileFetchFailed: h.reportProfileFetchFailed,
  reportProfileFetched: h.reportProfileFetched,
}));

import { GET as blogsGET } from '@/app/api/tumblr-connect/blogs/route';
import { POST as selectPOST } from '@/app/api/tumblr-connect/select/route';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { TumblrError } from '@/lib/errors';

const USER_ID = 'user-uuid-1';
const AVATAR = 'https://64.media.tumblr.com/avatar.jpg';
const EXPIRES_AT = new Date('2026-12-20T12:42:00.000Z');

const BLOGS = [
  {
    identifier: 'uuid-1',
    uuid: 'uuid-1',
    name: 'alpha',
    title: 'Alpha Blog',
    url: 'https://alpha.tumblr.com',
    avatarUrl: AVATAR,
  },
];

const SELECTION = {
  tokens: {
    access_token: 'tumblr-access',
    refresh_token: 'tumblr-refresh',
    token_type: 'bearer',
    expiry_date: EXPIRES_AT.getTime(),
  },
  blogs: BLOGS,
};

const BLOG_INFO = BLOGS[0];

function authOk(): void {
  h.requireSupabaseSession.mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'key' },
    error: null,
  });
}

function authMissing(): void {
  h.requireSupabaseSession.mockResolvedValue({
    auth: null,
    error: NextResponse.json(
      { success: false, error: 'Authentication required. Please log in.' },
      { status: 401 },
    ),
  });
}

function blogsRequest(state?: string): NextRequest {
  const url = state === undefined
    ? 'http://localhost/api/tumblr-connect/blogs'
    : `http://localhost/api/tumblr-connect/blogs?state=${encodeURIComponent(state)}`;
  return new NextRequest(url);
}

function selectRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/tumblr-connect/select', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.applyRateLimit.mockResolvedValue(null);
  authOk();
  h.readTumblrPendingBlogs.mockResolvedValue(BLOGS);
  h.readTumblrPendingSelection.mockResolvedValue(SELECTION);
  h.claimTumblrPendingState.mockResolvedValue({ state_hash: 'hash-1' });
  h.restoreTumblrPendingState.mockResolvedValue(undefined);
  h.fetchTumblrBlogInfo.mockResolvedValue(BLOG_INFO);
  h.upsertSocialAccount.mockResolvedValue({
    id: 'row-1',
    providerAccountId: 'uuid-1',
    accountName: 'Alpha Blog',
  });
});

describe('GET /api/tumblr-connect/blogs', () => {
  it('returns 429 when the blogs rate limit is exhausted', async () => {
    h.applyRateLimit.mockResolvedValueOnce(
      NextResponse.json({ success: false, error: 'Too many requests' }, { status: 429 }),
    );
    const res = await blogsGET(blogsRequest('state-1'));
    expect(res.status).toBe(429);
    expect(h.applyRateLimit).toHaveBeenCalledWith(expect.anything(), RATE_LIMITS.tumblrBlogs);
    expect(h.requireSupabaseSession).not.toHaveBeenCalled();
  });

  it('returns 401 without a session', async () => {
    authMissing();
    const res = await blogsGET(blogsRequest('state-1'));
    expect(res.status).toBe(401);
    expect(h.readTumblrPendingBlogs).not.toHaveBeenCalled();
  });

  it('returns 400 when state is missing or blank', async () => {
    for (const state of [undefined, '   ']) {
      const res = await blogsGET(blogsRequest(state));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        success: false,
        code: ERROR_CODES.VALIDATION_FAILED,
        error: errorMessage(ERROR_CODES.VALIDATION_FAILED),
        field: 'state',
      });
    }
    expect(h.readTumblrPendingBlogs).not.toHaveBeenCalled();
  });

  it('returns 410 when the pending selection expired', async () => {
    h.readTumblrPendingBlogs.mockResolvedValueOnce(null);
    const res = await blogsGET(blogsRequest('state-expired'));
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({
      success: false,
      code: ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED,
      error: errorMessage(ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED),
    });
    expect(h.readTumblrPendingBlogs).toHaveBeenCalledWith(
      { __service: 'tumblr' },
      'state-expired',
      USER_ID,
    );
  });

  it('maps the pending blogs for the selection page without exposing tokens', async () => {
    const res = await blogsGET(blogsRequest('state-1'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; blogs: unknown[] };
    expect(body).toEqual({
      success: true,
      blogs: [
        {
          blogIdentifier: 'uuid-1',
          blogName: 'alpha',
          blogTitle: 'Alpha Blog',
          blogUrl: 'https://alpha.tumblr.com',
          profilePictureUrl: AVATAR,
        },
      ],
    });
    expect(JSON.stringify(body)).not.toContain('tumblr-access');
    expect(JSON.stringify(body)).not.toContain('tumblr-refresh');
  });

  it('returns 500 and logs when the pending selection read fails', async () => {
    const failure = new Error('db read down');
    h.readTumblrPendingBlogs.mockRejectedValueOnce(failure);
    const res = await blogsGET(blogsRequest('state-1'));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({
      success: false,
      code: ERROR_CODES.INTERNAL_ERROR,
      error: errorMessage(ERROR_CODES.INTERNAL_ERROR),
    });
    expect(h.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[tumblr-connect/blogs] failed'),
      failure,
    );
  });
});

describe('POST /api/tumblr-connect/select', () => {
  it('returns 429 when the select rate limit is exhausted', async () => {
    h.applyRateLimit.mockResolvedValueOnce(
      NextResponse.json({ success: false, error: 'Too many requests' }, { status: 429 }),
    );
    const res = await selectPOST(selectRequest({ state: 's', blogIdentifier: 'uuid-1' }));
    expect(res.status).toBe(429);
    expect(h.applyRateLimit).toHaveBeenCalledWith(expect.anything(), RATE_LIMITS.tumblrSelect);
    expect(h.requireSupabaseSession).not.toHaveBeenCalled();
  });

  it('returns 401 without a session', async () => {
    authMissing();
    const res = await selectPOST(selectRequest({ state: 's', blogIdentifier: 'uuid-1' }));
    expect(res.status).toBe(401);
    expect(h.readTumblrPendingSelection).not.toHaveBeenCalled();
  });

  it('validates the body strictly and never reads pending state on invalid input', async () => {
    const cases: Array<{ body: unknown; field: string }> = [
      { body: {}, field: 'state' },
      { body: { state: '   ', blogIdentifier: 'uuid-1' }, field: 'state' },
      { body: { state: 'state-1' }, field: 'blogIdentifier' },
      { body: { state: 'state-1', blogIdentifier: '   ' }, field: 'blogIdentifier' },
      { body: { state: 'state-1', blogIdentifier: 'uuid-1', extra: true }, field: 'body' },
      { body: null, field: 'body' },
      { body: [], field: 'body' },
    ];
    for (const entry of cases) {
      const res = await selectPOST(selectRequest(entry.body));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        success: false,
        code: ERROR_CODES.VALIDATION_FAILED,
        error: errorMessage(ERROR_CODES.VALIDATION_FAILED),
        field: entry.field,
      });
    }
    const nonJson = await selectPOST(
      new NextRequest('http://localhost/api/tumblr-connect/select', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'not json {',
      }),
    );
    expect(nonJson.status).toBe(400);
    expect(await nonJson.json()).toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED, field: 'body' });
    expect(h.readTumblrPendingSelection).not.toHaveBeenCalled();
    expect(h.reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it('returns 410 when the pending selection expired', async () => {
    h.readTumblrPendingSelection.mockResolvedValueOnce(null);
    const res = await selectPOST(selectRequest({ state: 'state-expired', blogIdentifier: 'uuid-1' }));
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({
      success: false,
      code: ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED,
    });
    expect(h.fetchTumblrBlogInfo).not.toHaveBeenCalled();
    expect(h.claimTumblrPendingState).not.toHaveBeenCalled();
    expect(h.upsertSocialAccount).not.toHaveBeenCalled();
  });

  it('returns 404 when the chosen blog was not part of the pending selection', async () => {
    const res = await selectPOST(selectRequest({ state: 'state-1', blogIdentifier: 'other-blog' }));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({
      success: false,
      code: ERROR_CODES.TUMBLR_BLOG_NOT_AVAILABLE,
      error: errorMessage(ERROR_CODES.TUMBLR_BLOG_NOT_AVAILABLE),
    });
    expect(h.fetchTumblrBlogInfo).not.toHaveBeenCalled();
    expect(h.claimTumblrPendingState).not.toHaveBeenCalled();
    expect(h.upsertSocialAccount).not.toHaveBeenCalled();
    expect(h.reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it('returns 404 without fetching or reporting when the selected pending blog has an invalid name', async () => {
    h.readTumblrPendingSelection.mockResolvedValueOnce({
      tokens: SELECTION.tokens,
      blogs: [{ ...BLOGS[0], name: 'not a hostname' }],
    });
    const res = await selectPOST(selectRequest({ state: 'state-1', blogIdentifier: 'uuid-1' }));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({
      success: false,
      code: ERROR_CODES.TUMBLR_BLOG_NOT_AVAILABLE,
    });
    expect(h.fetchTumblrBlogInfo).not.toHaveBeenCalled();
    expect(h.claimTumblrPendingState).not.toHaveBeenCalled();
    expect(h.upsertSocialAccount).not.toHaveBeenCalled();
    expect(h.reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it('returns 410 when the pending tokens carry no access token', async () => {
    h.readTumblrPendingSelection.mockResolvedValueOnce({ tokens: {}, blogs: BLOGS });
    const res = await selectPOST(selectRequest({ state: 'state-1', blogIdentifier: 'uuid-1' }));
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({
      success: false,
      code: ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED,
    });
    expect(h.fetchTumblrBlogInfo).not.toHaveBeenCalled();
    expect(h.upsertSocialAccount).not.toHaveBeenCalled();
  });

  it('returns 502 and reports when blog validation fails', async () => {
    const failure = new Error('tumblr info down');
    h.fetchTumblrBlogInfo.mockRejectedValueOnce(failure);
    const res = await selectPOST(selectRequest({ state: 'state-1', blogIdentifier: 'uuid-1' }));
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({
      success: false,
      code: ERROR_CODES.TUMBLR_BLOG_CONNECT_FAILED,
      error: errorMessage(ERROR_CODES.TUMBLR_BLOG_CONNECT_FAILED),
    });
    expect(h.fetchTumblrBlogInfo).toHaveBeenCalledWith('uuid-1', 'tumblr-access');
    expect(h.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('[tumblr-connect/select] blog validation failed'),
      { error: 'tumblr info down' },
    );
    expect(h.reportProfileFetchFailed).toHaveBeenCalledWith('tumblr', 'connect', failure, USER_ID);
    expect(h.claimTumblrPendingState).not.toHaveBeenCalled();
    expect(h.upsertSocialAccount).not.toHaveBeenCalled();
  });

  it('returns 502 and reports when the fetched blog name is invalid', async () => {
    h.fetchTumblrBlogInfo.mockResolvedValueOnce({ ...BLOG_INFO, name: 'not a hostname' });
    const res = await selectPOST(selectRequest({ state: 'state-1', blogIdentifier: 'uuid-1' }));
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({
      success: false,
      code: ERROR_CODES.TUMBLR_BLOG_CONNECT_FAILED,
    });
    const [provider, trigger, reportedError, userId] = h.reportProfileFetchFailed.mock.calls[0] as [
      string,
      string,
      unknown,
      string,
    ];
    expect(provider).toBe('tumblr');
    expect(trigger).toBe('connect');
    expect(reportedError).toBeInstanceOf(TumblrError);
    expect(reportedError).toMatchObject({ code: 'api_error', status: 502 });
    expect(userId).toBe(USER_ID);
    expect(h.claimTumblrPendingState).not.toHaveBeenCalled();
    expect(h.upsertSocialAccount).not.toHaveBeenCalled();
  });

  it('returns 502 without reporting when Tumblr rejects the app client credentials', async () => {
    const failure = new TumblrError('invalid_client', 'Tumblr rejected the app client credentials.', 502);
    h.fetchTumblrBlogInfo.mockRejectedValueOnce(failure);
    const res = await selectPOST(selectRequest({ state: 'state-1', blogIdentifier: 'uuid-1' }));
    expect(res.status).toBe(502);
    expect(h.reportProfileFetchFailed).not.toHaveBeenCalled();
    expect(h.claimTumblrPendingState).not.toHaveBeenCalled();
    expect(h.upsertSocialAccount).not.toHaveBeenCalled();
  });

  it('returns 410 without writing the account when the atomic claim loses the race', async () => {
    h.claimTumblrPendingState.mockResolvedValueOnce(null);
    const res = await selectPOST(selectRequest({ state: 'state-1', blogIdentifier: 'uuid-1' }));
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({
      success: false,
      code: ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED,
    });
    expect(h.claimTumblrPendingState).toHaveBeenCalledWith(
      { __service: 'tumblr' },
      'state-1',
      USER_ID,
    );
    expect(h.upsertSocialAccount).not.toHaveBeenCalled();
    expect(h.reportProfileFetched).not.toHaveBeenCalled();
  });

  it('claims the pending state before upserting the Tumblr blog account with UUID and metadata', async () => {
    const order: string[] = [];
    h.readTumblrPendingSelection.mockImplementationOnce(async () => {
      order.push('read');
      return SELECTION;
    });
    h.fetchTumblrBlogInfo.mockImplementationOnce(async () => {
      order.push('validate');
      return BLOG_INFO;
    });
    h.claimTumblrPendingState.mockImplementationOnce(async () => {
      order.push('claim');
      return { state_hash: 'hash-1' };
    });
    h.upsertSocialAccount.mockImplementationOnce(async () => {
      order.push('upsert');
      return { id: 'row-1', providerAccountId: 'uuid-1', accountName: 'Alpha Blog' };
    });
    const res = await selectPOST(selectRequest({ state: 'state-1', blogIdentifier: 'uuid-1' }));
    expect(res.status).toBe(200);
    expect(order).toEqual(['read', 'validate', 'claim', 'upsert']);
    expect(h.upsertSocialAccount).toHaveBeenCalledWith(
      { __service: 'tumblr' },
      {
        userId: USER_ID,
        provider: 'tumblr',
        providerAccountId: 'uuid-1',
        accountName: 'Alpha Blog',
        accountMetadata: {
          blogIdentifier: 'uuid-1',
          blogName: 'alpha',
          blogTitle: 'Alpha Blog',
          profilePictureUrl: AVATAR,
          profileSyncedAt: expect.any(String),
        },
        tokens: {
          access_token: 'tumblr-access',
          refresh_token: 'tumblr-refresh',
          token_type: 'bearer',
          expiry_date: EXPIRES_AT.getTime(),
        },
        tokenExpiresAt: EXPIRES_AT,
      },
    );
    expect(h.reportProfileFetched).toHaveBeenCalledWith('tumblr', 'connect', {
      accountName: 'Alpha Blog',
      pictureUrl: AVATAR,
    });
    const body = (await res.json()) as {
      success: boolean;
      account: Record<string, unknown>;
    };
    expect(body.success).toBe(true);
    expect(body.account).toMatchObject({
      provider: 'tumblr',
      recordId: 'row-1',
      providerAccountId: 'uuid-1',
      accountName: 'Alpha Blog',
      blogIdentifier: 'uuid-1',
      blogName: 'alpha',
      blogTitle: 'Alpha Blog',
      profilePictureUrl: AVATAR,
      connectedAt: expect.any(Number),
      lastUsed: expect.any(Number),
    });
    expect(JSON.stringify(body)).not.toContain('tumblr-access');
    expect(JSON.stringify(body)).not.toContain('tumblr-refresh');
  });

  it('falls back to the blog hostname when the blog has no UUID and omits absent optional fields', async () => {
    const beta = {
      identifier: 'beta',
      uuid: undefined,
      name: 'beta',
      title: null,
      url: null,
      avatarUrl: null,
    };
    h.readTumblrPendingSelection.mockResolvedValueOnce({
      tokens: { access_token: 'access-only' },
      blogs: [beta],
    });
    h.fetchTumblrBlogInfo.mockResolvedValueOnce(beta);
    h.upsertSocialAccount.mockResolvedValueOnce({
      id: 'row-2',
      providerAccountId: 'beta',
      accountName: 'beta',
    });
    const res = await selectPOST(selectRequest({ state: 'state-2', blogIdentifier: 'beta' }));
    expect(res.status).toBe(200);
    expect(h.upsertSocialAccount).toHaveBeenCalledWith(
      { __service: 'tumblr' },
      {
        userId: USER_ID,
        provider: 'tumblr',
        providerAccountId: 'beta',
        accountName: 'beta',
        accountMetadata: {
          blogIdentifier: 'beta',
          blogName: 'beta',
          blogTitle: null,
          profileSyncedAt: expect.any(String),
        },
        tokens: { access_token: 'access-only', token_type: 'bearer' },
        tokenExpiresAt: null,
      },
    );
    expect(h.reportProfileFetched).toHaveBeenCalledWith('tumblr', 'connect', {
      accountName: 'beta',
      pictureUrl: null,
    });
    const body = (await res.json()) as { success: boolean; account: Record<string, unknown> };
    expect(body.account).not.toHaveProperty('profilePictureUrl');
    expect(body.account.blogTitle).toBeNull();
  });

  it('returns 500, restores the claimed pending state and logs an unexpected upsert failure', async () => {
    const failure = new Error('social accounts down');
    h.upsertSocialAccount.mockRejectedValueOnce(failure);
    const res = await selectPOST(selectRequest({ state: 'state-1', blogIdentifier: 'uuid-1' }));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({
      success: false,
      code: ERROR_CODES.INTERNAL_ERROR,
      error: errorMessage(ERROR_CODES.INTERNAL_ERROR),
    });
    expect(h.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[tumblr-connect/select] failed'),
      failure,
    );
    expect(h.reportProfileFetchFailed).toHaveBeenCalledWith('tumblr', 'connect', failure, USER_ID);
    expect(h.restoreTumblrPendingState).toHaveBeenCalledWith(
      { __service: 'tumblr' },
      { state_hash: 'hash-1' },
    );
  });

  it('returns 500 without reporting when the outer failure is an invalid_client misconfiguration', async () => {
    const failure = new TumblrError('invalid_client', 'Tumblr rejected the app client credentials.', 502);
    h.upsertSocialAccount.mockRejectedValueOnce(failure);
    const res = await selectPOST(selectRequest({ state: 'state-1', blogIdentifier: 'uuid-1' }));
    expect(res.status).toBe(500);
    expect(h.reportProfileFetchFailed).not.toHaveBeenCalled();
  });
});
