import { describe, it, expect, vi, beforeEach } from 'vitest';

const { refreshAccessToken, setCredentials } = vi.hoisted(() => ({
  refreshAccessToken: vi.fn(),
  setCredentials: vi.fn(),
}));

vi.mock('googleapis/build/src/apis/youtube/index.js', () => ({ youtube: vi.fn() }));
vi.mock('google-auth-library', () => ({
  OAuth2Client: class {
    setCredentials = setCredentials;
    refreshAccessToken = refreshAccessToken;
  },
}));
vi.mock('@/lib/logger', () => ({
  logger: { generateLogId: () => 'log-1', info: vi.fn(), warn: vi.fn(), error: vi.fn(), logUploadProgress: vi.fn() },
}));

import { refreshYoutubeTokenFromPayload } from '@/lib/youtube';

beforeEach(() => {
  refreshAccessToken.mockReset();
  setCredentials.mockReset();
  vi.stubEnv('GOOGLE_CLIENT_ID', 'cid');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret');
  vi.stubEnv('GOOGLE_REDIRECT_URI', 'https://app.example/cb');
});

describe('refreshYoutubeTokenFromPayload', () => {
  it('exchanges the stored refresh token and derives expiry from expiry_date', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    refreshAccessToken.mockResolvedValue({
      credentials: { access_token: 'at-2', refresh_token: 'rt-2', expiry_date: 1_700_000_000_000 + 3600_000 },
    });

    const result = await refreshYoutubeTokenFromPayload({ access_token: 'at-1', refresh_token: 'rt-1' });
    nowSpy.mockRestore();

    expect(setCredentials).toHaveBeenCalledWith({ refresh_token: 'rt-1' });
    expect(result).toEqual({ accessToken: 'at-2', refreshToken: 'rt-2', expiresInSeconds: 3600 });
  });

  it('keeps the stored refresh token and defaults expiry when Google returns neither', async () => {
    refreshAccessToken.mockResolvedValue({ credentials: { access_token: 'at-2' } });

    const result = await refreshYoutubeTokenFromPayload({ refresh_token: 'rt-1' });

    expect(result).toEqual({ accessToken: 'at-2', expiresInSeconds: 3600 });
    expect(result).not.toHaveProperty('refreshToken');
  });

  it('fails as a rejected grant when no refresh token is stored, without calling Google', async () => {
    await expect(refreshYoutubeTokenFromPayload({ access_token: 'at-1' })).rejects.toMatchObject({
      name: 'AuthError',
      authType: 'dead_grant',
    });
    expect(refreshAccessToken).not.toHaveBeenCalled();
  });

  it('classifies invalid_grant as a rejected grant', async () => {
    refreshAccessToken.mockRejectedValue({ response: { status: 400, data: { error: 'invalid_grant' } } });

    await expect(refreshYoutubeTokenFromPayload({ refresh_token: 'rt-1' })).rejects.toMatchObject({
      name: 'AuthError',
      authType: 'dead_grant',
    });
  });

  it('rethrows a transient refresh failure unchanged', async () => {
    const failure = { response: { status: 503, data: { error: 'backend_error' } } };
    refreshAccessToken.mockRejectedValue(failure);

    await expect(refreshYoutubeTokenFromPayload({ refresh_token: 'rt-1' })).rejects.toBe(failure);
  });

  it('fails as a rejected grant when Google returns no access token', async () => {
    refreshAccessToken.mockResolvedValue({ credentials: {} });

    await expect(refreshYoutubeTokenFromPayload({ refresh_token: 'rt-1' })).rejects.toMatchObject({
      name: 'AuthError',
      authType: 'dead_grant',
    });
  });
});
