import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/social-accounts', () => ({
  getSocialAccountTokens: vi.fn(),
  updateSocialAccountTokens: vi.fn(),
  findProviderAccountIdByRowId: vi.fn(),
}));
vi.mock('@/lib/pinterest', () => ({ refreshPinterestAccessToken: vi.fn() }));

import { AccountNotFoundError } from '@/lib/errors';
import { getValidPinterestAccessTokenForBoards } from '@/lib/pinterest-tokens';
import { findProviderAccountIdByRowId, getSocialAccountTokens } from '@/lib/social-accounts';

const supabase = { __mock: 'service-client' } as never;
const RECORD_ID = '640faaf8-ea2c-4799-a8a7-34d4745a4a44';
const PROVIDER_ACCOUNT_ID = '240942786223821264';

function storedTokens(): void {
  vi.mocked(getSocialAccountTokens).mockResolvedValue({
    tokens: { access_token: 'at-1' } as never,
    account: { id: 'acc-1' } as never,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getValidPinterestAccessTokenForBoards', () => {
  it('returns the stored token for a provider account id without a record lookup', async () => {
    storedTokens();
    await expect(
      getValidPinterestAccessTokenForBoards(supabase, 'user-1', PROVIDER_ACCOUNT_ID),
    ).resolves.toBe('at-1');
    expect(getSocialAccountTokens).toHaveBeenCalledWith(supabase, 'user-1', 'pinterest', PROVIDER_ACCOUNT_ID);
    expect(findProviderAccountIdByRowId).not.toHaveBeenCalled();
  });

  it('resolves a record id to the provider account id and returns its token', async () => {
    vi.mocked(getSocialAccountTokens)
      .mockRejectedValueOnce(
        new AccountNotFoundError(`Social account not found for pinterest/${RECORD_ID}`),
      )
      .mockResolvedValue({
        tokens: { access_token: 'at-1' } as never,
        account: { id: 'acc-1' } as never,
      });
    vi.mocked(findProviderAccountIdByRowId).mockResolvedValue(PROVIDER_ACCOUNT_ID);

    await expect(getValidPinterestAccessTokenForBoards(supabase, 'user-1', RECORD_ID)).resolves.toBe('at-1');
    expect(findProviderAccountIdByRowId).toHaveBeenCalledWith(supabase, 'user-1', 'pinterest', RECORD_ID);
    expect(getSocialAccountTokens).toHaveBeenCalledTimes(2);
    expect(getSocialAccountTokens).toHaveBeenLastCalledWith(supabase, 'user-1', 'pinterest', PROVIDER_ACCOUNT_ID);
  });

  it('throws AccountNotFoundError when the record id matches no account', async () => {
    vi.mocked(getSocialAccountTokens).mockRejectedValue(
      new AccountNotFoundError(`Social account not found for pinterest/${RECORD_ID}`),
    );
    vi.mocked(findProviderAccountIdByRowId).mockResolvedValue(null);

    await expect(
      getValidPinterestAccessTokenForBoards(supabase, 'user-1', RECORD_ID),
    ).rejects.toBeInstanceOf(AccountNotFoundError);
    expect(getSocialAccountTokens).toHaveBeenCalledTimes(1);
  });

  it('rethrows other token errors without a record lookup', async () => {
    vi.mocked(getSocialAccountTokens).mockRejectedValue(new Error('Failed to get social account: db down'));

    await expect(
      getValidPinterestAccessTokenForBoards(supabase, 'user-1', RECORD_ID),
    ).rejects.toThrow('Failed to get social account: db down');
    expect(findProviderAccountIdByRowId).not.toHaveBeenCalled();
  });
});
