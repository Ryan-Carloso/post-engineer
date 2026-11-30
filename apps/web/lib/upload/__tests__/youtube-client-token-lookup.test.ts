import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getAuthenticatedClient } from '@/lib/upload/handlers';
import { AccountNotFoundError, AuthError } from '@/lib/errors';
import { TokenDecryptError } from '@/lib/token-crypto';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { markAccountNeedsReconnect } from '@/lib/account-needs-reconnect';
import { classifySnapshotFailure } from '@/lib/metrics/snapshot-failure';

vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/account-needs-reconnect', () => ({ markAccountNeedsReconnect: vi.fn(async () => undefined) }));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({})) }));
vi.mock('@/lib/social-accounts', () => ({
  getSocialAccountTokens: vi.fn(),
  touchSocialAccount: vi.fn(),
  updateSocialAccountTokens: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getAuthenticatedClient token lookup failures', () => {
  it('turns a deleted account row into the account_not_found AuthError, classified account_gone', async () => {
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(
      new AccountNotFoundError('Social account not found for youtube/UC-gone'),
    );

    const caught = await getAuthenticatedClient('user-1', 'UC-gone').catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(AuthError);
    expect(caught).toMatchObject({ authType: 'account_not_found' });
    expect(classifySnapshotFailure(caught)).toBe('account_gone');
    expect(markAccountNeedsReconnect).not.toHaveBeenCalled();
  });

  it('turns an undecryptable token into the account_not_found AuthError and flags the account', async () => {
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(new TokenDecryptError('bad ciphertext'));

    const caught = await getAuthenticatedClient('user-1', 'UC-dead').catch((error: unknown) => error);

    expect(caught).toMatchObject({ authType: 'account_not_found' });
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith('user-1', 'youtube', 'UC-dead');
  });

  it('rethrows a database failure unchanged so it stays transient', async () => {
    const outage = new Error('Failed to get social account: connection terminated');
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(outage);

    const caught = await getAuthenticatedClient('user-1', 'UC-live').catch((error: unknown) => error);

    expect(caught).toBe(outage);
    expect(classifySnapshotFailure(caught)).toBe('transient');
    expect(markAccountNeedsReconnect).not.toHaveBeenCalled();
  });
});
