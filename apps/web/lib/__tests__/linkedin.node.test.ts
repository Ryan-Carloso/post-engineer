import { createLinkedInResumableUpload } from '@/lib/upload/resumable/linkedin';
import { uploadToCompletion } from '@/lib/upload/resumable/driver';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

vi.mock('@/lib/token-crypto', () => ({
  encryptTokens: vi.fn((payload: Record<string, unknown>) => `v1.mock.${Buffer.from(JSON.stringify(payload)).toString('base64')}`),
  decryptTokens: vi.fn(),
}));

import {
  LinkedinError,
  buildLinkedInAuthorizationUrl,
  LINKEDIN_SCOPES,
  exchangeLinkedInCodeForToken,
  refreshLinkedInTokenFromPayload,
  fetchLinkedInMemberProfile,
  canListLinkedInOrganizations,
  fetchLinkedInAdminOrganizations,
  initializeLinkedInVideoUpload,
  createLinkedInMemberPost,
  createLinkedInOrganizationPost,
  LINKEDIN_VIDEO_MAX_BYTES,
  LINKEDIN_API_VERSION,
} from '@/lib/linkedin';

const ENV = {
  LINKEDIN_CLIENT_ID: 'client-1',
  LINKEDIN_CLIENT_SECRET: 'secret-1',
  LINKEDIN_REDIRECT_URI: 'https://post-engineer.com/api/linkedin-auth/callback',
};

describe('linkedin — constantes', () => {
  it('exposes documented limits and API version', () => {
    expect(LINKEDIN_VIDEO_MAX_BYTES).toBe(5 * 1024 * 1024 * 1024);
    expect(LINKEDIN_API_VERSION).toMatch(/^\d{6}$/);
    expect(LINKEDIN_SCOPES).toContain('w_member_social');
    expect(LINKEDIN_SCOPES).toContain('openid');
  });
});

describe('buildLinkedInAuthorizationUrl', () => {
  it('builds the OAuth URL with scopes and a PKCE-less state', () => {
    process.env.LINKEDIN_CLIENT_ID = ENV.LINKEDIN_CLIENT_ID;
    process.env.LINKEDIN_REDIRECT_URI = ENV.LINKEDIN_REDIRECT_URI;
    const url = new URL(buildLinkedInAuthorizationUrl('state-abc'));
    expect(url.origin + url.pathname).toBe('https://www.linkedin.com/oauth/v2/authorization');
    expect(url.searchParams.get('client_id')).toBe('client-1');
    expect(url.searchParams.get('state')).toBe('state-abc');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toContain('w_member_social');
    expect(url.searchParams.get('scope')).toContain('openid');
    expect(url.searchParams.get('redirect_uri')).toBe(ENV.LINKEDIN_REDIRECT_URI);
    delete process.env.LINKEDIN_CLIENT_ID;
    delete process.env.LINKEDIN_REDIRECT_URI;
  });

  it('fails explicitly without env (no fallback)', () => {
    delete process.env.LINKEDIN_CLIENT_ID;
    expect(() => buildLinkedInAuthorizationUrl('s')).toThrow(LinkedinError);
  });
});

describe('exchangeLinkedInCodeForToken', () => {
  beforeEach(() => {
    process.env.LINKEDIN_CLIENT_ID = ENV.LINKEDIN_CLIENT_ID;
    process.env.LINKEDIN_CLIENT_SECRET = ENV.LINKEDIN_CLIENT_SECRET;
    process.env.LINKEDIN_REDIRECT_URI = ENV.LINKEDIN_REDIRECT_URI;
    mockFetch.mockReset();
  });

  it('exchanges the code for an access token with version headers', async () => {
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'at-1', expires_in: 5184000 }), { status: 200 }));
    const token = await exchangeLinkedInCodeForToken('code-1');
    expect(token.access_token).toBe('at-1');
    expect(token.expires_in).toBe(5184000);
    const [url, init] = mockFetch.mock.calls[0];
    expect(String(url)).toContain('/oauth/v2/accessToken');
    expect((init as RequestInit).method).toBe('POST');
  });

  it('returns the refresh credential and its expiry when LinkedIn issues one', async () => {
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'at-1', expires_in: 5184000, refresh_token: 'rt-1', refresh_token_expires_in: 31536000 }), { status: 200 }));
    const token = await exchangeLinkedInCodeForToken('code-1');
    expect(token.refresh_token).toBe('rt-1');
    expect(token.refresh_token_expires_in).toBe(31536000);
  });

  it('returns null refresh fields when LinkedIn issues none', async () => {
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'at-1', expires_in: 5184000 }), { status: 200 }));
    const token = await exchangeLinkedInCodeForToken('code-1');
    expect(token.refresh_token).toBeNull();
    expect(token.refresh_token_expires_in).toBeNull();
  });

  it('a LinkedIn 400 error becomes LinkedinError with the API message', async () => {
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'code expired' }), { status: 400 }));
    await expect(exchangeLinkedInCodeForToken('bad')).rejects.toMatchObject({ name: 'LinkedInError' });
  });
});

describe('refreshLinkedInTokenFromPayload', () => {
  beforeEach(() => {
    process.env.LINKEDIN_CLIENT_ID = ENV.LINKEDIN_CLIENT_ID;
    process.env.LINKEDIN_CLIENT_SECRET = ENV.LINKEDIN_CLIENT_SECRET;
    mockFetch.mockReset();
  });

  it('exchanges the stored refresh credential for a new access token', async () => {
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'at-2', expires_in: 5184000, refresh_token: 'rt-2', refresh_token_expires_in: 30000000 }), { status: 200 }));
    const before = Date.now();
    const refreshed = await refreshLinkedInTokenFromPayload({ access_token: 'at-1', refresh_token: 'rt-1' });
    expect(refreshed.accessToken).toBe('at-2');
    expect(refreshed.refreshToken).toBe('rt-2');
    expect(refreshed.expiresInSeconds).toBe(5184000);
    expect(refreshed.refreshTokenExpiresAt).toBeGreaterThanOrEqual(before + 30000000 * 1000);
    expect(refreshed.refreshTokenExpiresAt).toBeLessThanOrEqual(Date.now() + 30000000 * 1000);
    const [url, init] = mockFetch.mock.calls[0];
    expect(String(url)).toContain('/oauth/v2/accessToken');
    const body = new URLSearchParams(String((init as RequestInit).body));
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('rt-1');
  });

  it('omits the refresh credential when LinkedIn does not rotate it', async () => {
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'at-2', expires_in: 5184000 }), { status: 200 }));
    const refreshed = await refreshLinkedInTokenFromPayload({ access_token: 'at-1', refresh_token: 'rt-1' });
    expect(refreshed).toEqual({ accessToken: 'at-2', expiresInSeconds: 5184000 });
  });

  it('fails unauthorized with a named code when no refresh credential is stored', async () => {
    await expect(refreshLinkedInTokenFromPayload({ access_token: 'at-1' })).rejects.toMatchObject({
      name: 'LinkedInError',
      statusCode: 401,
      message: expect.stringContaining('LINKEDIN_REFRESH_TOKEN_MISSING'),
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('maps a dead refresh grant to unauthorized', async () => {
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }));
    await expect(refreshLinkedInTokenFromPayload({ refresh_token: 'rt-dead' })).rejects.toMatchObject({
      name: 'LinkedInError',
      statusCode: 401,
      message: expect.stringContaining('LINKEDIN_TOKEN_REFRESH_FAILED'),
    });
  });

  it('maps a LinkedIn 500 to a transient failure', async () => {
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'server_error' }), { status: 500 }));
    await expect(refreshLinkedInTokenFromPayload({ refresh_token: 'rt-1' })).rejects.toMatchObject({
      name: 'LinkedInError',
      statusCode: 502,
      message: expect.stringContaining('LINKEDIN_TOKEN_REFRESH_FAILED'),
    });
  });
});

describe('fetchLinkedInMemberProfile / fetchLinkedInAdminOrganizations', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('profile returns id, name and picture', async () => {
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ sub: 'member-123', name: 'Ryan C', picture: 'https://media.licdn.com/p.jpg' }), { status: 200 }));
    const profile = await fetchLinkedInMemberProfile('at-1');
    expect(profile).toEqual({ id: 'member-123', name: 'Ryan C', picture: 'https://media.licdn.com/p.jpg' });
    const [, init] = mockFetch.mock.calls[0];
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer at-1');
    expect(headers['Linkedin-Version']).toBe(LINKEDIN_API_VERSION);
    expect(headers['X-Restli-Protocol-Version']).toBe('2.0.0');
  });

  it('profile picture is null when userinfo omits it or sends a non-string', async () => {
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ sub: 'm', picture: 42 }), { status: 200 }));
    expect((await fetchLinkedInMemberProfile('at-1')).picture).toBeNull();
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ sub: 'm', picture: '' }), { status: 200 }));
    expect((await fetchLinkedInMemberProfile('at-1')).picture).toBeNull();
  });

  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });

  it('lists the pages the member administers in the format LinkedIn documents, with their names', async () => {
    mockFetch
      .mockResolvedValueOnce(json({
        elements: [
          { role: 'ADMINISTRATOR', organization: 'urn:li:organization:111', roleAssignee: 'urn:li:person:x', state: 'APPROVED' },
          { role: 'ADMINISTRATOR', organizationTarget: 'urn:li:organization:222', state: 'APPROVED' },
          { role: 'ADMINISTRATOR', organization: 'urn:li:organization:111', state: 'APPROVED' },
          { role: 'ADMINISTRATOR', organization: 'urn:li:organizationBrand:9', state: 'APPROVED' },
        ],
      }))
      .mockResolvedValueOnce(json({ localizedName: 'Minha Page' }))
      .mockResolvedValueOnce(json({ localizedName: '' }));
    await expect(fetchLinkedInAdminOrganizations('at-1')).resolves.toEqual([
      { id: 'urn:li:organization:111', name: 'Minha Page' },
      { id: 'urn:li:organization:222', name: null },
    ]);
    expect(mockFetch.mock.calls.map(([url]) => String(url))).toEqual([
      'https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED',
      'https://api.linkedin.com/rest/organizations/111',
      'https://api.linkedin.com/rest/organizations/222',
    ]);
  });

  it('keeps a page whose name could not be read', async () => {
    mockFetch
      .mockResolvedValueOnce(json({ elements: [{ organization: 'urn:li:organization:111' }] }))
      .mockResolvedValueOnce(json({ message: 'no' }, 500));
    await expect(fetchLinkedInAdminOrganizations('at-1')).resolves.toEqual([{ id: 'urn:li:organization:111', name: null }]);
  });

  it.each([
    ['the answer of LinkedIn', JSON.stringify({ message: 'Invalid param', access_token: 'abc123secret' }), /^LINKEDIN_ORGS_FAILED: status 400: .*Invalid param/],
    ['nothing more for an empty answer', '', /^LINKEDIN_ORGS_FAILED: status 400$/],
  ])('says %s when the page list fails, without secrets', async (_label, body, message) => {
    mockFetch.mockResolvedValueOnce(new Response(body, { status: 400 }));
    const error = await fetchLinkedInAdminOrganizations('at-1').catch((failure: unknown) => failure);
    expect(error).toMatchObject({ name: 'LinkedInError', statusCode: 400, message: expect.stringMatching(message) });
    expect(String(error)).not.toContain('abc123secret');
  });

  it.each([
    [['openid', 'profile', 'w_member_social'], false],
    [[], false],
    [['w_member_social', 'rw_organization_admin'], true],
    [['r_organization_admin'], true],
  ])('reads pages with the scopes %j: %s', (scopes, allowed) => {
    expect(canListLinkedInOrganizations(scopes)).toBe(allowed);
  });

  it.each([
    ['openid,profile,w_member_social', ['openid', 'profile', 'w_member_social']],
    ['openid profile', ['openid', 'profile']],
    [undefined, []],
  ])('reads the granted scopes from %j', async (scope, scopes) => {
    Object.assign(process.env, ENV);
    mockFetch.mockResolvedValueOnce(json({ access_token: 'at-1', expires_in: 60, scope }));
    await expect(exchangeLinkedInCodeForToken('c')).resolves.toMatchObject({ scopes });
  });
});

describe('video upload flow', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('initialize → part with ETag → finalize with the part ids; URN returned', async () => {
    mockFetch
      .mockResolvedValueOnce(new Response(JSON.stringify({
        value: {
          video: 'urn:li:video:V1',
          uploadToken: 'ut-1',
          uploadInstructions: [{ uploadUrl: 'https://upload.linkedin.com/part1', firstByte: 0, lastByte: 9, partNumber: 0 }],
        },
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { etag: 'etag-1' } }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    const upload = createLinkedInResumableUpload({ accessToken: 'at-1', ownerUrn: 'urn:li:person:member-123', contentType: 'video/mp4' });
    const result = await uploadToCompletion(upload, new Blob([new Uint8Array(10)]));

    expect(result.video).toBe('urn:li:video:V1');
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(mockFetch.mock.calls[1][0]).toBe('https://upload.linkedin.com/part1');
    expect(mockFetch.mock.calls[1][1].method).toBe('PUT');
    expect(String(mockFetch.mock.calls[2][0])).toContain('finalizeUpload');
    const finalizeBody = JSON.parse(String(mockFetch.mock.calls[2][1].body)) as { finalizeUploadRequest: unknown };
    expect(finalizeBody.finalizeUploadRequest).toEqual({ video: 'urn:li:video:V1', uploadToken: 'ut-1', uploadedPartIds: ['etag-1'] });
  });

  it('rejects buffers above 5GB without any network call', async () => {
    await expect(
      initializeLinkedInVideoUpload('at-1', 'urn:li:person:1', LINKEDIN_VIDEO_MAX_BYTES + 1, 'video/mp4'),
    ).rejects.toMatchObject({ name: 'LinkedInError' });
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe('posts', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('member post uses author=person and returns the post URN', async () => {
    mockFetch.mockResolvedValueOnce(new Response(
      JSON.stringify({ id: 'urn:li:share:789' }),
      { status: 201, headers: { 'x-restli-id': 'urn:li:share:789' } },
    ));
    const urn = await createLinkedInMemberPost('at-1', 'member-123', 'urn:li:video:V1', 'meu post');
    expect(urn).toBe('urn:li:share:789');
    const [, init] = mockFetch.mock.calls[0];
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.author).toBe('urn:li:person:member-123');
    expect(body.commentary).toBe('meu post');
    expect(body.content.media.id).toBe('urn:li:video:V1');
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers['Linkedin-Version']).toBe(LINKEDIN_API_VERSION);
  });

  it('member post with several image URNs uses the multiImage content', async () => {
    mockFetch.mockResolvedValueOnce(new Response(
      JSON.stringify({ id: 'urn:li:share:791' }),
      { status: 201, headers: { 'x-restli-id': 'urn:li:share:791' } },
    ));
    const urn = await createLinkedInMemberPost('at-1', 'member-123', ['urn:li:image:I1', 'urn:li:image:I2'], 'album');
    expect(urn).toBe('urn:li:share:791');
    const [, init] = mockFetch.mock.calls[0];
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.content).toEqual({
      multiImage: { images: [{ id: 'urn:li:image:I1' }, { id: 'urn:li:image:I2' }] },
    });
  });

  it('organization post uses author=organization', async () => {
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ id: 'urn:li:share:790' }), { status: 201 }));
    const urn = await createLinkedInOrganizationPost('at-1', 'urn:li:organization:111', 'urn:li:video:V1', 'post da page');
    expect(urn).toBe('urn:li:share:790');
    const [, init] = mockFetch.mock.calls[0];
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.author).toBe('urn:li:organization:111');
  });
});
