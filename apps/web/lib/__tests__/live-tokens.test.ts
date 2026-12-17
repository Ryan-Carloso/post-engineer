import { beforeEach, describe, expect, it, vi } from 'vitest';

const serviceClient = vi.hoisted(() => ({ marker: 'service-client' }));

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => serviceClient }));
vi.mock('@/lib/social-accounts', () => ({ getSocialAccountTokens: vi.fn() }));
vi.mock('@/lib/upload/handlers', () => ({ getAuthenticatedClient: vi.fn() }));

import { liveAccessToken } from '@/lib/live-tokens';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { getAuthenticatedClient } from '@/lib/upload/handlers';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('liveAccessToken youtube', () => {
  it('returns a fresh access token from the authenticated client for the account', async () => {
    vi.mocked(getAuthenticatedClient).mockResolvedValue({
      getAccessToken: async () => ({ token: 'yt-token' }),
    } as never);
    await expect(liveAccessToken('user-1', 'youtube', 'channel-1')).resolves.toBe('yt-token');
    expect(getAuthenticatedClient).toHaveBeenCalledWith('user-1', 'channel-1');
    expect(getSocialAccountTokens).not.toHaveBeenCalled();
  });

  it('fails with a reconnect message when the token is empty or missing', async () => {
    vi.mocked(getAuthenticatedClient).mockResolvedValue({
      getAccessToken: async () => ({ token: '' }),
    } as never);
    await expect(liveAccessToken('user-1', 'youtube', 'channel-1')).rejects.toThrow(
      'YouTube access token is missing. Reconnect the YouTube account.',
    );
    vi.mocked(getAuthenticatedClient).mockResolvedValue({
      getAccessToken: async () => ({ token: null }),
    } as never);
    await expect(liveAccessToken('user-1', 'youtube', 'channel-1')).rejects.toThrow(
      'YouTube access token is missing. Reconnect the YouTube account.',
    );
  });
});

describe('liveAccessToken facebook', () => {
  it('returns the stored page token read through the service client', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue({
      tokens: { access_token: 'page-token' },
    } as never);
    await expect(liveAccessToken('user-1', 'facebook', 'page-1')).resolves.toBe('page-token');
    expect(getSocialAccountTokens).toHaveBeenCalledWith(serviceClient, 'user-1', 'facebook', 'page-1');
    expect(getAuthenticatedClient).not.toHaveBeenCalled();
  });

  it('fails with a reconnect message when the page token is empty or missing', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue({ tokens: { access_token: '' } } as never);
    await expect(liveAccessToken('user-1', 'facebook', 'page-1')).rejects.toThrow(
      'Facebook access token is missing. Reconnect the Facebook Page.',
    );
    vi.mocked(getSocialAccountTokens).mockResolvedValue({ tokens: {} } as never);
    await expect(liveAccessToken('user-1', 'facebook', 'page-1')).rejects.toThrow(
      'Facebook access token is missing. Reconnect the Facebook Page.',
    );
  });
});
