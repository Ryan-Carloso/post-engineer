import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/social-accounts', () => ({
  getSocialAccountTokens: vi.fn(),
  updateSocialAccountTokens: vi.fn(),
}));
vi.mock('@/lib/kick', () => ({ refreshKickAccessToken: vi.fn() }));

import { KickError } from '@/lib/errors';
import { getValidKickAccessToken } from '@/lib/kick-tokens';
import { getSocialAccountTokens, updateSocialAccountTokens } from '@/lib/social-accounts';
import { refreshKickAccessToken } from '@/lib/kick';

const supabase = { __mock: 'service-client' } as never;

function storedTokens(tokens: Record<string, unknown>): void {
  vi.mocked(getSocialAccountTokens).mockResolvedValue({
    tokens: tokens as never,
    account: { id: 'acc-1' } as never,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(refreshKickAccessToken).mockResolvedValue({
    accessToken: 'at-new',
    refreshToken: 'rt-new',
    expiresIn: 3600,
    tokenType: 'Bearer',
    scope: 'user:read channel:read channel:write streamkey:read',
  });
});

describe('getValidKickAccessToken', () => {
  it('returns the stored token when it has not expired', async () => {
    storedTokens({ access_token: 'at-1', refresh_token: 'rt-1', expiry_date: Date.now() + 60_000 });
    await expect(getValidKickAccessToken(supabase, 'user-1', '12345')).resolves.toBe('at-1');
    expect(refreshKickAccessToken).not.toHaveBeenCalled();
    expect(updateSocialAccountTokens).not.toHaveBeenCalled();
  });

  it('refreshes an expired token and persists the rotated pair', async () => {
    storedTokens({ access_token: 'at-1', refresh_token: 'rt-1', expiry_date: Date.now() - 1000 });
    await expect(getValidKickAccessToken(supabase, 'user-1', '12345')).resolves.toBe('at-new');
    expect(refreshKickAccessToken).toHaveBeenCalledWith('rt-1');
    expect(updateSocialAccountTokens).toHaveBeenCalledWith(
      supabase,
      'user-1',
      'kick',
      '12345',
      expect.objectContaining({
        access_token: 'at-new',
        refresh_token: 'rt-new',
        token_type: 'Bearer',
      }),
    );
    const saved = vi.mocked(updateSocialAccountTokens).mock.calls[0][4];
    expect(saved.expiry_date).toBeGreaterThan(Date.now());
    expect(saved.expiry_date).toBeLessThanOrEqual(Date.now() + 3600 * 1000);
  });

  it('throws 401 when no access token is stored', async () => {
    storedTokens({ refresh_token: 'rt-1' });
    const error = await getValidKickAccessToken(supabase, 'user-1', '12345').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KickError);
    expect((error as KickError).statusCode).toBe(401);
    expect(refreshKickAccessToken).not.toHaveBeenCalled();
  });

  it('throws 401 when the token expired and no refresh token is stored', async () => {
    storedTokens({ access_token: 'at-1', expiry_date: Date.now() - 1000 });
    await expect(getValidKickAccessToken(supabase, 'user-1', '12345')).rejects.toThrow(
      'Kick token expired',
    );
    expect(refreshKickAccessToken).not.toHaveBeenCalled();
    expect(updateSocialAccountTokens).not.toHaveBeenCalled();
  });
});
