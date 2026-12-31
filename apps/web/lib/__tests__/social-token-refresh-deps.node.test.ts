import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  listExpiring: vi.fn(),
  saveRefreshed: vi.fn(async () => 'saved'),
  syncTokenAlarm: vi.fn(async () => 'scheduled'),
  notifyAccountBreak: vi.fn(async () => undefined),
  refreshThreadsToken: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({}) }));
vi.mock('@/lib/social-token-refresh-store', () => ({
  createTokenRefreshStore: () => ({ listExpiring: h.listExpiring, saveRefreshed: h.saveRefreshed }),
}));
vi.mock('@/lib/dispatch/token-alarm', () => ({ syncTokenAlarm: h.syncTokenAlarm }));
vi.mock('@/lib/account-needs-reconnect', () => ({ markAccountNeedsReconnect: vi.fn(async () => undefined) }));
vi.mock('@/lib/account-break-reason', () => ({ recordAccountBreakReason: vi.fn(async () => undefined) }));
vi.mock('@/lib/owner-alert-mail', () => ({ notifyAccountBreak: h.notifyAccountBreak }));
vi.mock('@/lib/threads', () => ({ refreshThreadsToken: h.refreshThreadsToken }));
vi.mock('@/lib/instagram', () => ({ InstagramService: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: h.logError, warn: vi.fn() } }));

import { recordAccountBreakReason } from '@/lib/account-break-reason';
import { ThreadsError } from '@/lib/errors';
import { createTokenRefreshDeps, refreshTokenIfNeeded } from '@/lib/social-token-refresh-deps';

const NOW = new Date('2030-01-01T00:00:00.000Z');
const candidate = {
  id: 'row-1',
  userId: 'u1',
  provider: 'threads' as const,
  providerAccountId: 'th-1',
  tokens: { access_token: 'old' },
  updatedAt: 't',
};

beforeEach(() => vi.clearAllMocks());

describe('refreshTokenIfNeeded', () => {
  it('refreshes the one account and re-arms its token alarm at the new expiry', async () => {
    h.listExpiring.mockResolvedValue([candidate]);
    h.refreshThreadsToken.mockResolvedValue({ access_token: 'new', expires_in: 100 });
    expect(await refreshTokenIfNeeded('row-1', () => NOW)).toBe('refreshed');
    expect(h.listExpiring).toHaveBeenCalledWith(['youtube', 'instagram', 'linkedin', 'threads', 'facebook', 'pinterest', 'fanvue', 'tumblr', 'blogger'], null, expect.any(Date), 1, 'row-1');
    expect(h.syncTokenAlarm).toHaveBeenCalledWith('row-1', new Date(NOW.getTime() + 100_000), 'threads');
  });

  it('emails the owner before answering an unauthorized refresh', async () => {
    h.listExpiring.mockResolvedValue([candidate]);
    const error = new ThreadsError('THREADS_TOKEN_REFRESH_FAILED: status 401', 401);
    h.refreshThreadsToken.mockRejectedValue(error);
    expect(await refreshTokenIfNeeded('row-1', () => NOW)).toBe('unauthorized');
    expect(h.notifyAccountBreak).toHaveBeenCalledWith({
      userId: 'u1',
      provider: 'threads',
      accountId: 'th-1',
      socialAccountId: 'row-1',
      error,
    });
    expect(recordAccountBreakReason).toHaveBeenCalledWith('u1', 'threads', 'th-1', error);
    expect(h.syncTokenAlarm).not.toHaveBeenCalled();
  });

  it('logs a failed owner alert without failing the refresh answer', async () => {
    const mailError = new Error('smtp down');
    h.notifyAccountBreak.mockRejectedValueOnce(mailError);
    await createTokenRefreshDeps().reportBroken(candidate, new Error('dead'));
    expect(h.logError).toHaveBeenCalledWith('[token-refresh] owner alert failed', mailError);
  });
});
