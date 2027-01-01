import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  getSocialAccountTokens: vi.fn(),
  refreshTokenIfNeeded: vi.fn(),
  warn: vi.fn(),
}));

vi.mock('@/lib/social-accounts', () => ({ getSocialAccountTokens: h.getSocialAccountTokens }));
vi.mock('@/lib/social-token-refresh-deps', () => ({ refreshTokenIfNeeded: h.refreshTokenIfNeeded }));
vi.mock('@/lib/logger', () => ({ logger: { warn: h.warn, info: vi.fn(), error: vi.fn() } }));

import { expiresWithinRefreshWindow, getFreshSocialAccountTokens } from '@/lib/upload/fresh-token';

const DAY = 24 * 60 * 60 * 1000;
const supabase = {} as never;

function stored(token: string, expiresInMs: number | null, extra: { refreshToken?: string; needsReconnect?: boolean } = {}) {
  return {
    tokens: { access_token: token, ...(extra.refreshToken === undefined ? {} : { refresh_token: extra.refreshToken }) },
    account: {
      id: 'row-1',
      tokenExpiresAt: expiresInMs === null ? null : new Date(Date.now() + expiresInMs).toISOString(),
      needsReconnect: extra.needsReconnect === true,
    },
  };
}

beforeEach(() => vi.clearAllMocks());

describe('expiresWithinRefreshWindow', () => {
  it('is true for a token inside the window or already expired', () => {
    const now = Date.parse('2030-01-01T00:00:00.000Z');
    expect(expiresWithinRefreshWindow(new Date(now + 2 * DAY).toISOString(), now)).toBe(true);
    expect(expiresWithinRefreshWindow(new Date(now + 30 * DAY).toISOString(), now)).toBe(false);
    expect(expiresWithinRefreshWindow(new Date(now - DAY).toISOString(), now)).toBe(true);
    expect(expiresWithinRefreshWindow(null, now)).toBe(false);
  });

  it('uses the five-minute window for Tumblr tokens', () => {
    const now = Date.parse('2030-01-01T00:00:00.000Z');
    expect(expiresWithinRefreshWindow(new Date(now + 2 * 60 * 1000).toISOString(), now, 'tumblr')).toBe(true);
    expect(expiresWithinRefreshWindow(new Date(now + 15 * 60 * 1000).toISOString(), now, 'tumblr')).toBe(false);
    expect(expiresWithinRefreshWindow(new Date(now + 15 * 60 * 1000).toISOString(), now, 'instagram')).toBe(true);
  });
});

describe('getFreshSocialAccountTokens', () => {
  it('uses the stored token as is when it is far from expiry, without a refresh', async () => {
    h.getSocialAccountTokens.mockResolvedValue(stored('tok', 30 * DAY));
    const result = await getFreshSocialAccountTokens(supabase, 'u1', 'instagram', 'ig-1');
    expect(result.tokens.access_token).toBe('tok');
    expect(h.refreshTokenIfNeeded).not.toHaveBeenCalled();
  });

  it('refreshes a token inside the window before publishing and reads the new one', async () => {
    h.getSocialAccountTokens.mockResolvedValueOnce(stored('old', 2 * DAY)).mockResolvedValueOnce(stored('new', 60 * DAY));
    h.refreshTokenIfNeeded.mockResolvedValue('refreshed');
    const result = await getFreshSocialAccountTokens(supabase, 'u1', 'threads', 'th-1');
    expect(h.refreshTokenIfNeeded).toHaveBeenCalledWith('row-1');
    expect(h.getSocialAccountTokens).toHaveBeenCalledTimes(2);
    expect(result.tokens.access_token).toBe('new');
  });

  it('refreshes a Tumblr token only when it expires within five minutes', async () => {
    h.getSocialAccountTokens.mockResolvedValue(stored('still-fresh', 15 * 60 * 1000));
    const near = await getFreshSocialAccountTokens(supabase, 'u1', 'tumblr', 'blog-1');
    expect(near.tokens.access_token).toBe('still-fresh');
    expect(h.refreshTokenIfNeeded).not.toHaveBeenCalled();

    h.getSocialAccountTokens.mockResolvedValueOnce(stored('old-tu', 2 * 60 * 1000)).mockResolvedValueOnce(stored('new-tu', 42 * 60 * 1000));
    h.refreshTokenIfNeeded.mockResolvedValue('refreshed');
    const refreshed = await getFreshSocialAccountTokens(supabase, 'u1', 'tumblr', 'blog-1');
    expect(h.refreshTokenIfNeeded).toHaveBeenCalledWith('row-1');
    expect(refreshed.tokens.access_token).toBe('new-tu');
  });

  it('uses a Facebook Page token with no expiry as is, even with no refresh credential stored', async () => {
    h.getSocialAccountTokens.mockResolvedValue(stored('legacy-page-token', null));
    const result = await getFreshSocialAccountTokens(supabase, 'u1', 'facebook', 'page-1');
    expect(h.refreshTokenIfNeeded).not.toHaveBeenCalled();
    expect(result.tokens.access_token).toBe('legacy-page-token');
  });

  it('still attempts a refresh for a null-expiry account of another network', async () => {
    h.getSocialAccountTokens.mockResolvedValue(stored('ig-token', null));
    h.refreshTokenIfNeeded.mockResolvedValue('unauthorized');
    const result = await getFreshSocialAccountTokens(supabase, 'u1', 'instagram', 'ig-1');
    expect(h.refreshTokenIfNeeded).toHaveBeenCalledWith('row-1');
    expect(result.tokens.access_token).toBe('ig-token');
  });

  it('does not refresh an armed never-expires Facebook account on use', async () => {
    h.getSocialAccountTokens.mockResolvedValue(stored('page-token', null, { refreshToken: 'user-token' }));
    const result = await getFreshSocialAccountTokens(supabase, 'u1', 'facebook', 'page-1');
    expect(h.refreshTokenIfNeeded).not.toHaveBeenCalled();
    expect(result.tokens.access_token).toBe('page-token');
  });

  it('does not re-attempt a refresh once the account is marked needs-reconnect', async () => {
    h.getSocialAccountTokens.mockResolvedValue(stored('legacy-page-token', null, { needsReconnect: true }));
    const result = await getFreshSocialAccountTokens(supabase, 'u1', 'facebook', 'page-1');
    expect(h.refreshTokenIfNeeded).not.toHaveBeenCalled();
    expect(result.tokens.access_token).toBe('legacy-page-token');

    h.getSocialAccountTokens.mockResolvedValue(stored('old', 2 * DAY, { needsReconnect: true }));
    const expiring = await getFreshSocialAccountTokens(supabase, 'u1', 'instagram', 'ig-1');
    expect(h.refreshTokenIfNeeded).not.toHaveBeenCalled();
    expect(expiring.tokens.access_token).toBe('old');
  });

  it('publishes with the current token when the refresh fails or was not needed', async () => {
    h.getSocialAccountTokens.mockResolvedValue(stored('old', 2 * DAY));
    h.refreshTokenIfNeeded.mockResolvedValueOnce('failed').mockRejectedValueOnce(new Error('db down'));
    expect((await getFreshSocialAccountTokens(supabase, 'u1', 'instagram', 'ig-1')).tokens.access_token).toBe('old');
    expect((await getFreshSocialAccountTokens(supabase, 'u1', 'instagram', 'ig-1')).tokens.access_token).toBe('old');
    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.getSocialAccountTokens).toHaveBeenCalledTimes(2);
  });
});
