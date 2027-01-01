import { describe, expect, it, vi } from 'vitest';
import { refreshExpiringSocialTokens, TOKEN_REFRESH_BATCH_LIMIT } from '@/lib/social-token-refresh';
import type { TokenRefreshCandidate, TokenRefreshDeps, TokenRefreshProvider } from '@/lib/social-token-refresh';

const NOW = new Date('2026-11-17T12:00:00Z');

function account(userId: string, index: number, provider: TokenRefreshProvider, hoursLeft: number): TokenRefreshCandidate {
  return {
    id: `${userId}-${provider}-${String(index).padStart(3, '0')}`,
    userId,
    provider,
    providerAccountId: `${userId}-${index}`,
    tokens: { access_token: userId, refresh_token: userId },
    tokenExpiresAt: new Date(NOW.getTime() + hoursLeft * 3_600_000).toISOString(),
    updatedAt: NOW.toISOString(),
  };
}

function accounts(userId: string, count: number, provider: TokenRefreshProvider, hoursLeft: number): TokenRefreshCandidate[] {
  return Array.from({ length: count }, (_, index) => account(userId, index, provider, hoursLeft));
}

function run(rows: TokenRefreshCandidate[]) {
  const refreshed: string[] = [];
  const refresh = vi.fn(async (_tokens: unknown, candidate: TokenRefreshCandidate) => {
    if (candidate.userId === 'broken') throw new Error('network down');
    refreshed.push(candidate.id);
    return { accessToken: 'new', expiresInSeconds: 5_184_000 };
  });
  const deps: TokenRefreshDeps = {
    store: {
      listExpiring: vi.fn(async (providers, _after, _before, limit, _onlyId, skipUserIds = []) => rows
        .filter((row) => providers.includes(row.provider) && !skipUserIds.includes(row.userId))
        .slice(0, limit)),
      saveRefreshed: vi.fn(async () => 'saved' as const),
    },
    refreshers: {
      youtube: refresh, instagram: refresh, linkedin: refresh, threads: refresh, facebook: refresh,
      pinterest: refresh, fanvue: refresh, tumblr: refresh, blogger: refresh,
    },
    isUnauthorized: () => false,
    reportBroken: vi.fn(async () => undefined),
    rearm: vi.fn(async () => undefined),
    track: vi.fn(),
    logger: { info: vi.fn(), error: vi.fn() },
    now: () => NOW,
  };
  return { deps, refresh, refreshed };
}

describe('refreshExpiringSocialTokens batch share', () => {
  it('refreshes a healthy account behind a full batch of failing accounts of another user', async () => {
    const { deps, refresh, refreshed } = run([
      ...accounts('broken', TOKEN_REFRESH_BATCH_LIMIT * 2, 'instagram', 1),
      account('healthy', 0, 'instagram', 48),
    ]);

    const report = await refreshExpiringSocialTokens(deps);

    expect(refreshed).toEqual(['healthy-instagram-000']);
    expect(refresh).toHaveBeenCalledTimes(TOKEN_REFRESH_BATCH_LIMIT);
    expect(report.truncated).toBe(true);
  });

  it('shares the batch across networks too', async () => {
    const { deps, refreshed } = run([
      ...accounts('broken', 30, 'instagram', 1),
      ...accounts('broken', 30, 'threads', 1),
      account('healthy', 0, 'facebook', 48),
    ]);

    await refreshExpiringSocialTokens(deps);

    expect(refreshed).toEqual(['healthy-facebook-000']);
  });

  it('gives the whole batch to one user when nobody else waits', async () => {
    const { deps, refreshed } = run(accounts('only', TOKEN_REFRESH_BATCH_LIMIT + 5, 'instagram', 1));

    const report = await refreshExpiringSocialTokens(deps);

    expect(refreshed).toHaveLength(TOKEN_REFRESH_BATCH_LIMIT);
    expect(report.truncated).toBe(true);
  });
});
