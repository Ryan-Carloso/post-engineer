import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })),
}));

vi.mock('@/lib/social-accounts', () => ({
  upsertSocialAccount: vi.fn(async () => ({ id: 'row-1' })),
}));

vi.mock('@/lib/account-profile-telemetry', () => ({
  reportProfileFetchFailed: vi.fn(async () => undefined),
  reportProfileFetched: vi.fn(),
}));

vi.mock('@/lib/request-auth', () => ({
  requireWebSession: vi.fn(),
  requireSupabaseSession: vi.fn(),
}));

vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn().mockResolvedValue(null) };
});

vi.mock('@/lib/hashnode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/hashnode')>()),
  listHashnodePublications: vi.fn(),
  resolveHashnodePublication: vi.fn(),
}));

import { NextResponse } from 'next/server';
import { POST } from '@/app/api/hashnode-connect/route';
import { POST as listPublications } from '@/app/api/hashnode-connect/publications/route';
import { requireSupabaseSession, requireWebSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { upsertSocialAccount } from '@/lib/social-accounts';
import { reportProfileFetchFailed, reportProfileFetched } from '@/lib/account-profile-telemetry';
import { HashnodeError } from '@/lib/errors';
import {
  listHashnodePublications,
  resolveHashnodePublication,
  type HashnodePublication,
  type HashnodeUser,
} from '@/lib/hashnode';

const USER_ID = 'user-uuid-1';
const PAT = 'hn_pat_supersecret_token_123';
const PUBLICATION_ID = '6612a1b2c3d4e5f60718293a';

const USER: HashnodeUser = {
  id: 'user-1',
  username: 'alice',
  name: 'Alice',
  profilePicture: 'https://cdn.hashnode.com/avatar.png',
};

function publication(overrides: Partial<HashnodePublication> = {}): HashnodePublication {
  return {
    id: PUBLICATION_ID,
    title: 'Alice Writes',
    displayTitle: 'Alice Writes',
    url: 'https://blog.alice.dev',
    host: 'blog.alice.dev',
    canonicalURL: null,
    favicon: 'https://cdn.hashnode.com/favicon.png',
    isTeam: false,
    author: USER,
    domainInfo: {
      hashnodeSubdomain: 'alice',
      domain: { host: 'blog.alice.dev', ready: true },
      wwwPrefixedDomain: null,
    },
    ...overrides,
  };
}

function mockSession(present = true): void {
  const result = (present
    ? { auth: { userId: USER_ID, accessToken: 'test-key', isApiKey: false, isOAuth: false }, error: null }
    : { auth: null, error: null }) as never;
  vi.mocked(requireWebSession).mockResolvedValue(result);
  vi.mocked(requireSupabaseSession).mockResolvedValue(result);
}

function formRequest(path: string, fields: Record<string, string>): Request {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) formData.append(key, value);
  return new Request(`http://localhost${path}`, { method: 'POST', body: formData });
}

function jsonRequest(path: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-key' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSession();
  vi.mocked(listHashnodePublications).mockResolvedValue({ user: USER, publications: [publication()] });
  vi.mocked(resolveHashnodePublication).mockResolvedValue({ user: USER, publication: publication() });
});

describe('POST /api/hashnode-connect', () => {
  it('is rate limited with its own bucket', async () => {
    vi.mocked(applyRateLimit).mockResolvedValueOnce(NextResponse.json({ success: false }, { status: 429 }));
    const response = await POST(jsonRequest('/api/hashnode-connect', { pat: PAT }));
    expect(response.status).toBe(429);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.hashnodeConnect);
    expect(listHashnodePublications).not.toHaveBeenCalled();
  });

  it('answers 401 without a session and never calls Hashnode', async () => {
    mockSession(false);
    const response = await POST(jsonRequest('/api/hashnode-connect', { pat: PAT }));
    expect(response.status).toBe(401);
    expect(listHashnodePublications).not.toHaveBeenCalled();
    expect(resolveHashnodePublication).not.toHaveBeenCalled();
  });

  it.each([
    ['missing PAT', {}, 'expected string'],
    ['blank PAT', { pat: '   ' }, 'Personal Access Token is required'],
    ['unknown field', { pat: PAT, extra: 'x' }, 'Unrecognized key'],
    ['null selector', { pat: PAT, publication: null }, 'expected string'],
    ['two selectors', { pat: PAT, publication: PUBLICATION_ID, publicationHost: 'blog.alice.dev' }, 'only one publication'],
  ])('answers 400 for %s before calling Hashnode', async (_name, body, message) => {
    const response = await POST(jsonRequest('/api/hashnode-connect', body));
    expect(response.status).toBe(400);
    expect(String((await response.json()).error)).toContain(message);
    expect(listHashnodePublications).not.toHaveBeenCalled();
    expect(resolveHashnodePublication).not.toHaveBeenCalled();
    expect(upsertSocialAccount).not.toHaveBeenCalled();
  });

  it('answers 400 for malformed JSON', async () => {
    const response = await POST(jsonRequest('/api/hashnode-connect', '{not json'));
    expect(response.status).toBe(400);
    expect(listHashnodePublications).not.toHaveBeenCalled();
  });

  it('auto-selects a single publication and saves the publication id, metadata and raw PAT', async () => {
    vi.mocked(listHashnodePublications).mockResolvedValue({ user: USER, publications: [publication()] });
    const response = await POST(formRequest('/api/hashnode-connect', { pat: `  ${PAT}  ` }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      accountId: 'row-1',
      publicationId: PUBLICATION_ID,
      publicationTitle: 'Alice Writes',
      publicationUrl: 'https://blog.alice.dev',
      publicationHost: 'blog.alice.dev',
    });
    expect(listHashnodePublications).toHaveBeenCalledWith(PAT);
    expect(resolveHashnodePublication).not.toHaveBeenCalled();
    expect(upsertSocialAccount).toHaveBeenCalledWith(expect.anything(), {
      userId: USER_ID,
      provider: 'hashnode',
      providerAccountId: PUBLICATION_ID,
      accountName: 'Alice Writes',
      accountMetadata: expect.objectContaining({
        title: 'Alice Writes',
        url: 'https://blog.alice.dev',
        host: 'blog.alice.dev',
        domainInfo: publication().domainInfo,
        avatar: 'https://cdn.hashnode.com/favicon.png',
        icon: 'https://cdn.hashnode.com/favicon.png',
      }),
      tokens: { access_token: PAT, token_type: 'hashnode_pat' },
    });
    expect(reportProfileFetched).toHaveBeenCalledWith('hashnode', 'connect', {
      accountName: 'Alice Writes',
      pictureUrl: 'https://cdn.hashnode.com/favicon.png',
    });
  });

  it('requires an explicit selection when the user has several publications', async () => {
    vi.mocked(listHashnodePublications).mockResolvedValue({
      user: USER,
      publications: [publication(), publication({ id: 'pub-2', title: 'Second', url: 'https://second.dev', host: 'second.dev' })],
    });
    const response = await POST(jsonRequest('/api/hashnode-connect', { pat: PAT }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      success: false,
      code: 'HASHNODE_PUBLICATION_REQUIRED',
    });
    expect(upsertSocialAccount).not.toHaveBeenCalled();
  });

  it('reports when the user has no Pro publications visible', async () => {
    vi.mocked(listHashnodePublications).mockResolvedValue({ user: USER, publications: [] });
    const response = await POST(jsonRequest('/api/hashnode-connect', { pat: PAT }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      success: false,
      code: 'HASHNODE_NO_PUBLICATIONS',
    });
    expect(upsertSocialAccount).not.toHaveBeenCalled();
  });

  it.each([
    ['publication', { pat: PAT, publication: `  ${PUBLICATION_ID}  ` }],
    ['publicationId', { pat: PAT, publicationId: PUBLICATION_ID }],
    ['publicationHost', { pat: PAT, publicationHost: '  blog.alice.dev  ' }],
  ])('resolves an explicit %s selector without listing publications', async (field, body) => {
    const response = await POST(jsonRequest('/api/hashnode-connect', body));
    expect(response.status).toBe(200);
    const selector = field === 'publicationHost' ? 'blog.alice.dev' : PUBLICATION_ID;
    expect(resolveHashnodePublication).toHaveBeenCalledWith(PAT, selector);
    expect(listHashnodePublications).not.toHaveBeenCalled();
    expect(upsertSocialAccount).toHaveBeenCalledTimes(1);
  });

  it('supports a form body with the publication selector', async () => {
    const response = await POST(formRequest('/api/hashnode-connect', { pat: PAT, publication: PUBLICATION_ID }));
    expect(response.status).toBe(200);
    expect(resolveHashnodePublication).toHaveBeenCalledWith(PAT, PUBLICATION_ID);
  });

  it.each([
    ['unauthorized', 401, 'HASHNODE_TOKEN_REJECTED'],
    ['plan_required', 422, 'HASHNODE_PLAN_REQUIRED'],
    ['publication_permission', 403, 'HASHNODE_PUBLICATION_PERMISSION_DENIED'],
    ['publication_not_found', 404, 'HASHNODE_PUBLICATION_NOT_FOUND'],
    ['rate_limited', 429, 'HASHNODE_RATE_LIMITED'],
    ['content_rejected', 400, 'VALIDATION_FAILED'],
    ['transient', 503, 'HASHNODE_CONNECT_FAILED'],
    ['api_error', 502, 'HASHNODE_CONNECT_FAILED'],
    ['redirect_blocked', 502, 'HASHNODE_CONNECT_FAILED'],
    ['publish_unknown', 502, 'HASHNODE_CONNECT_FAILED'],
  ] as const)('maps a Hashnode %s error to %i + %s without leaking the PAT', async (code, status, errorCode) => {
    vi.mocked(listHashnodePublications).mockRejectedValue(
      new HashnodeError(code, `safe ${code} message`, status, { detail: `upstream ${PAT}` }),
    );
    const response = await POST(jsonRequest('/api/hashnode-connect', { pat: PAT }));
    expect(response.status).toBe(status);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, code: errorCode });
    expect(JSON.stringify(body)).not.toContain(PAT);
    expect(JSON.stringify(body)).not.toContain('upstream');
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).toHaveBeenCalledWith(
      'hashnode',
      'connect',
      expect.any(HashnodeError),
      USER_ID,
    );
  });

  it('maps an unknown error to 500 and saves nothing', async () => {
    vi.mocked(resolveHashnodePublication).mockRejectedValue(new Error(`boom ${PAT}`));
    const response = await POST(jsonRequest('/api/hashnode-connect', { pat: PAT, publication: PUBLICATION_ID }));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, code: 'INTERNAL_ERROR' });
    expect(JSON.stringify(body)).not.toContain(PAT);
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('hashnode', 'connect', expect.any(Error), USER_ID);
  });
});

describe('POST /api/hashnode-connect/publications', () => {
  it('is rate limited with its own bucket', async () => {
    vi.mocked(applyRateLimit).mockResolvedValueOnce(NextResponse.json({ success: false }, { status: 429 }));
    const response = await listPublications(jsonRequest('/api/hashnode-connect/publications', { pat: PAT }));
    expect(response.status).toBe(429);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.hashnodePublications);
    expect(listHashnodePublications).not.toHaveBeenCalled();
  });

  it('answers 401 without a session', async () => {
    mockSession(false);
    const response = await listPublications(jsonRequest('/api/hashnode-connect/publications', { pat: PAT }));
    expect(response.status).toBe(401);
    expect(listHashnodePublications).not.toHaveBeenCalled();
  });

  it.each([
    ['missing PAT', {}, 'expected string'],
    ['blank PAT', { pat: '  ' }, 'Personal Access Token is required'],
    ['unknown field', { pat: PAT, publication: 'x' }, 'Unrecognized key'],
  ])('answers 400 for %s before calling Hashnode', async (_name, body, message) => {
    const response = await listPublications(jsonRequest('/api/hashnode-connect/publications', body));
    expect(response.status).toBe(400);
    expect(String((await response.json()).error)).toContain(message);
    expect(listHashnodePublications).not.toHaveBeenCalled();
  });

  it('lists publications with display title and avatar fallbacks', async () => {
    vi.mocked(listHashnodePublications).mockResolvedValue({
      user: USER,
      publications: [
        publication(),
        publication({
          id: 'pub-2',
          title: 'Raw',
          displayTitle: 'Pretty',
          url: 'https://second.dev',
          host: 'second.dev',
          favicon: null,
          author: { ...USER, profilePicture: 'https://cdn.hashnode.com/other.png' },
        }),
        publication({
          id: 'pub-3',
          title: 'Plain',
          displayTitle: 'Plain',
          url: 'https://third.dev',
          host: 'third.dev',
          favicon: null,
          author: null,
        }),
      ],
    });
    const response = await listPublications(jsonRequest('/api/hashnode-connect/publications', { pat: ` ${PAT} ` }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      publications: [
        {
          id: PUBLICATION_ID,
          title: 'Alice Writes',
          url: 'https://blog.alice.dev',
          host: 'blog.alice.dev',
          avatarUrl: 'https://cdn.hashnode.com/favicon.png',
        },
        {
          id: 'pub-2',
          title: 'Pretty',
          url: 'https://second.dev',
          host: 'second.dev',
          avatarUrl: 'https://cdn.hashnode.com/other.png',
        },
        {
          id: 'pub-3',
          title: 'Plain',
          url: 'https://third.dev',
          host: 'third.dev',
        },
      ],
    });
    expect(listHashnodePublications).toHaveBeenCalledWith(PAT);
  });

  it('supports a form body', async () => {
    const response = await listPublications(formRequest('/api/hashnode-connect/publications', { pat: PAT }));
    expect(response.status).toBe(200);
    expect(listHashnodePublications).toHaveBeenCalledWith(PAT);
  });

  it.each([
    ['unauthorized', 401, 'HASHNODE_TOKEN_REJECTED'],
    ['plan_required', 422, 'HASHNODE_PLAN_REQUIRED'],
    ['publication_permission', 403, 'HASHNODE_PUBLICATION_PERMISSION_DENIED'],
    ['publication_not_found', 404, 'HASHNODE_PUBLICATION_NOT_FOUND'],
    ['rate_limited', 429, 'HASHNODE_RATE_LIMITED'],
    ['transient', 503, 'HASHNODE_CONNECT_FAILED'],
    ['api_error', 502, 'HASHNODE_CONNECT_FAILED'],
    ['redirect_blocked', 502, 'HASHNODE_CONNECT_FAILED'],
  ] as const)('maps a Hashnode %s error to %i + %s without leaking the PAT', async (code, status, errorCode) => {
    vi.mocked(listHashnodePublications).mockRejectedValue(
      new HashnodeError(code, `safe ${code} message`, status, { detail: `upstream ${PAT}` }),
    );
    const response = await listPublications(jsonRequest('/api/hashnode-connect/publications', { pat: PAT }));
    expect(response.status).toBe(status);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, code: errorCode });
    expect(JSON.stringify(body)).not.toContain(PAT);
    expect(JSON.stringify(body)).not.toContain('upstream');
    expect(reportProfileFetchFailed).toHaveBeenCalledWith(
      'hashnode',
      'connect',
      expect.any(HashnodeError),
      USER_ID,
    );
  });
});
