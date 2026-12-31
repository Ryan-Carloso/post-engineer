import { describe, expect, it, vi } from 'vitest';
import {
  refreshAccountTokenNowWith,
  refreshExpiringSocialTokens,
  refreshTokenIfNeededWith,
  TOKEN_REFRESH_FAILED_EVENT,
  TUMBLR_TOKEN_REFRESH_WINDOW_MS,
  type TokenRefreshCandidate,
  type TokenRefreshDeps,
  type TokenRefreshStore,
  type TokenRefresher,
} from '@/lib/social-token-refresh';
import { isUnauthorizedError } from '@/lib/account-break';
import { TumblrError } from '@/lib/errors';

const NOW = new Date('2026-11-17T12:00:00Z');
const MINUTE = 60 * 1000;

function tumblrCandidate(overrides: Partial<TokenRefreshCandidate> = {}): TokenRefreshCandidate {
  return {
    id: 'row-tumblr',
    userId: '11111111-1111-4111-8111-111111111111',
    provider: 'tumblr',
    providerAccountId: 'blog-uuid-1',
    tokens: {
      access_token: 'old-access',
      refresh_token: 'refresh-1',
      token_type: 'bearer',
      expiry_date: NOW.getTime() + 2 * MINUTE,
    },
    tokenExpiresAt: new Date(NOW.getTime() + 2 * MINUTE).toISOString(),
    updatedAt: '2026-11-17T11:58:00.000000+00:00',
    ...overrides,
  };
}

function baseDeps(
  candidate: TokenRefreshCandidate,
  refresher: TokenRefresher,
): {
  deps: TokenRefreshDeps;
  saveRefreshed: ReturnType<typeof vi.fn>;
  reportBroken: ReturnType<typeof vi.fn>;
  rearm: ReturnType<typeof vi.fn>;
  track: ReturnType<typeof vi.fn>;
  logger: { info: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
} {
  const saveRefreshed = vi.fn<TokenRefreshStore['saveRefreshed']>(async () => 'saved');
  const reportBroken = vi.fn(async () => undefined);
  const rearm = vi.fn(async () => 'scheduled');
  const track = vi.fn();
  const logger = { info: vi.fn(), error: vi.fn() };
  const store: TokenRefreshStore = {
    listExpiring: vi.fn(async (providers) =>
      providers.includes('tumblr') ? [candidate] : [],
    ),
    saveRefreshed,
  };
  const deps: TokenRefreshDeps = {
    store,
    refreshers: {
      instagram: vi.fn(async () => ({ accessToken: 'ig', expiresInSeconds: 100 })),
      threads: vi.fn(async () => ({ accessToken: 'th', expiresInSeconds: 100 })),
      tumblr: refresher,
      youtube: vi.fn(async () => ({ accessToken: 'yt', expiresInSeconds: 100 })),
      facebook: vi.fn(async () => ({ accessToken: 'fb', expiresInSeconds: 100 })),
      pinterest: vi.fn(async () => ({ accessToken: 'pin', expiresInSeconds: 100 })),
      fanvue: vi.fn(async () => ({ accessToken: 'fv', expiresInSeconds: 100 })),
      blogger: vi.fn(async () => ({ accessToken: 'bl', expiresInSeconds: 100 })),
      linkedin: vi.fn(async () => ({ accessToken: 'li', expiresInSeconds: 100 })),
    },
    isUnauthorized: isUnauthorizedError,
    reportBroken,
    rearm,
    track,
    logger,
    now: () => NOW,
  };
  return { deps, saveRefreshed, reportBroken, rearm, track, logger };
}

describe('Tumblr token refresh rotation', () => {
  it('persists the rotated refresh token, new access token and expiry, and re-arms with the Tumblr window', async () => {
    const candidate = tumblrCandidate();
    const refresher = vi.fn(async () => ({
      accessToken: 'new-access',
      refreshToken: 'refresh-2',
      expiresInSeconds: 2_520,
    }));
    const { deps, saveRefreshed, rearm } = baseDeps(candidate, refresher);

    const report = await refreshExpiringSocialTokens(deps);

    const expiresAt = new Date(NOW.getTime() + 2_520 * 1000);
    expect(refresher).toHaveBeenCalledWith(candidate.tokens, candidate);
    expect(saveRefreshed).toHaveBeenCalledWith(
      candidate,
      {
        access_token: 'new-access',
        refresh_token: 'refresh-2',
        token_type: 'bearer',
        expiry_date: expiresAt.getTime(),
      },
      expiresAt,
    );
    expect(rearm).toHaveBeenCalledWith(candidate.id, expiresAt, 'tumblr');
    expect(report).toEqual({ refreshed: 1, failed: 0, unauthorized: 0, skipped: 0, truncated: false });
  });

  it('rejects a refresh answer with an empty rotated refresh token', async () => {
    const candidate = tumblrCandidate();
    const refresher = vi.fn(async () => ({
      accessToken: 'new-access',
      refreshToken: '',
      expiresInSeconds: 2_520,
    }));
    const { deps, saveRefreshed } = baseDeps(candidate, refresher);

    const report = await refreshExpiringSocialTokens(deps);

    expect(saveRefreshed).not.toHaveBeenCalled();
    expect(report.failed).toBe(1);
  });
});

describe('Tumblr refresh failure classification', () => {
  it.each([
    ['a 503 server error', new TumblrError('transient', 'Tumblr is unavailable', 503)],
    ['a network failure', new Error('fetch failed: ECONNRESET')],
    ['an invalid_client app misconfiguration', new TumblrError('invalid_client', 'Tumblr rejected the app client credentials.', 502)],
  ])('does not mark the account for reconnect on %s', async (_label, error) => {
    const candidate = tumblrCandidate();
    const refresher = vi.fn(async () => {
      throw error;
    });
    const { deps, reportBroken, track } = baseDeps(candidate, refresher);

    const report = await refreshExpiringSocialTokens(deps);

    expect(reportBroken).not.toHaveBeenCalled();
    expect(track).toHaveBeenCalledWith(
      TOKEN_REFRESH_FAILED_EVENT,
      expect.objectContaining({ provider: 'tumblr', unauthorized: false }),
    );
    expect(report).toEqual({ refreshed: 0, failed: 1, unauthorized: 0, skipped: 0, truncated: false });
  });

  it.each([
    ['invalid_grant', new TumblrError('invalid_grant', 'Refresh token invalid', 400)],
    ['revoked', new TumblrError('revoked', 'Refresh token revoked', 401)],
    ['unauthorized', new TumblrError('unauthorized', 'Unauthorized', 403)],
  ])('reports a broken account on Tumblr %s', async (_label, error) => {
    const candidate = tumblrCandidate();
    const refresher = vi.fn(async () => {
      throw error;
    });
    const { deps, reportBroken, track } = baseDeps(candidate, refresher);

    const report = await refreshExpiringSocialTokens(deps);

    expect(reportBroken).toHaveBeenCalledWith(candidate, error);
    expect(track).toHaveBeenCalledWith(
      TOKEN_REFRESH_FAILED_EVENT,
      expect.objectContaining({ provider: 'tumblr', unauthorized: true }),
    );
    expect(report).toEqual({ refreshed: 0, failed: 1, unauthorized: 1, skipped: 0, truncated: false });
  });

  it('uses the five-minute Tumblr window before publish, and forces a refresh after a reactive 401', async () => {
    const candidate = tumblrCandidate({
      tokenExpiresAt: new Date(NOW.getTime() + 6 * MINUTE).toISOString(),
    });
    const refresher = vi.fn(async () => ({
      accessToken: 'new-access',
      refreshToken: 'refresh-2',
      expiresInSeconds: 2_520,
    }));
    const { deps, saveRefreshed } = baseDeps(candidate, refresher);
    const getCandidate = vi.fn(async () => candidate);
    deps.store = { ...deps.store, getCandidate };

    expect(TUMBLR_TOKEN_REFRESH_WINDOW_MS).toBe(5 * MINUTE);
    expect(await refreshTokenIfNeededWith(deps, 'row-tumblr')).toBe('not_due');
    expect(refresher).not.toHaveBeenCalled();

    expect(await refreshAccountTokenNowWith(deps, 'row-tumblr')).toBe('refreshed');
    expect(refresher).toHaveBeenCalledTimes(1);
    expect(saveRefreshed).toHaveBeenCalledWith(
      candidate,
      expect.objectContaining({ access_token: 'new-access', refresh_token: 'refresh-2' }),
      new Date(NOW.getTime() + 2_520 * 1000),
    );
  });
});

describe('token refresh single-flight lease', () => {
  it('serializes two processes refreshing the same account and reuses the rotated token once', async () => {
    let current = tumblrCandidate();
    let leaseOwner: string | null = null;
    let releaseGate: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const saveRefreshed = vi.fn(async (_candidate: TokenRefreshCandidate, tokens: TokenRefreshCandidate['tokens'], expiresAt: Date) => {
      current = {
        ...current,
        tokens,
        tokenExpiresAt: expiresAt.toISOString(),
        updatedAt: '2026-11-17T12:00:01.000000+00:00',
      };
      return 'saved' as const;
    });
    const acquireLease = vi.fn(async (_accountId: string, ownerId: string) => {
      if (leaseOwner === null || leaseOwner === ownerId) {
        leaseOwner = ownerId;
        return true;
      }
      return false;
    });
    const releaseLease = vi.fn(async (_accountId: string, ownerId: string) => {
      if (leaseOwner === ownerId) leaseOwner = null;
    });
    const store: TokenRefreshStore = {
      listExpiring: vi.fn(async (providers) => (providers.includes('tumblr') ? [current] : [])),
      saveRefreshed,
      getCandidate: vi.fn(async () => current),
      acquireLease,
      releaseLease,
    };
    const refresher = vi.fn(async () => {
      await gate;
      return { accessToken: 'new-access', refreshToken: 'refresh-2', expiresInSeconds: 2_520 };
    });
    const makeDeps = (wait?: (ms: number) => Promise<void>): TokenRefreshDeps => ({
      store,
      refreshers: {
        instagram: vi.fn(async () => ({ accessToken: 'ig', expiresInSeconds: 100 })),
        threads: vi.fn(async () => ({ accessToken: 'th', expiresInSeconds: 100 })),
        tumblr: refresher,
        youtube: vi.fn(async () => ({ accessToken: 'yt', expiresInSeconds: 100 })),
        facebook: vi.fn(async () => ({ accessToken: 'fb', expiresInSeconds: 100 })),
        pinterest: vi.fn(async () => ({ accessToken: 'pin', expiresInSeconds: 100 })),
        fanvue: vi.fn(async () => ({ accessToken: 'fv', expiresInSeconds: 100 })),
        blogger: vi.fn(async () => ({ accessToken: 'bl', expiresInSeconds: 100 })),
        linkedin: vi.fn(async () => ({ accessToken: 'li', expiresInSeconds: 100 })),
      },
      isUnauthorized: isUnauthorizedError,
      reportBroken: vi.fn(async () => undefined),
      rearm: vi.fn(async () => 'scheduled'),
      track: vi.fn(),
      logger: { info: vi.fn(), error: vi.fn() },
      now: () => NOW,
      ...(wait === undefined ? {} : { wait }),
    });

    const first = refreshAccountTokenNowWith(makeDeps(), 'row-tumblr');
    const second = refreshAccountTokenNowWith(
      makeDeps(async () => {
        releaseGate();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }),
      'row-tumblr',
    );

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult).toBe('refreshed');
    expect(secondResult).toBe('skipped');
    expect(refresher).toHaveBeenCalledTimes(1);
    expect(saveRefreshed).toHaveBeenCalledTimes(1);
    expect(releaseLease).toHaveBeenCalledTimes(2);
    expect(current.tokens.refresh_token).toBe('refresh-2');
  });

  it('releases the lease before awaiting the owner alert for a broken account', async () => {
    const candidate = tumblrCandidate();
    const order: string[] = [];
    const error = new TumblrError('invalid_grant', 'Refresh token invalid', 400);
    const store: TokenRefreshStore = {
      listExpiring: vi.fn(async (providers) => (providers.includes('tumblr') ? [candidate] : [])),
      saveRefreshed: vi.fn<TokenRefreshStore['saveRefreshed']>(async () => 'saved'),
      acquireLease: vi.fn(async () => true),
      releaseLease: vi.fn(async () => {
        order.push('release');
      }),
    };
    const reportBroken = vi.fn(async () => {
      order.push('report');
    });
    const deps: TokenRefreshDeps = {
      store,
      refreshers: {
        instagram: vi.fn(async () => ({ accessToken: 'ig', expiresInSeconds: 100 })),
        threads: vi.fn(async () => ({ accessToken: 'th', expiresInSeconds: 100 })),
        tumblr: vi.fn(async () => {
          throw error;
        }),
        youtube: vi.fn(async () => ({ accessToken: 'yt', expiresInSeconds: 100 })),
        facebook: vi.fn(async () => ({ accessToken: 'fb', expiresInSeconds: 100 })),
        pinterest: vi.fn(async () => ({ accessToken: 'pin', expiresInSeconds: 100 })),
        fanvue: vi.fn(async () => ({ accessToken: 'fv', expiresInSeconds: 100 })),
        blogger: vi.fn(async () => ({ accessToken: 'bl', expiresInSeconds: 100 })),
        linkedin: vi.fn(async () => ({ accessToken: 'li', expiresInSeconds: 100 })),
      },
      isUnauthorized: isUnauthorizedError,
      reportBroken,
      rearm: vi.fn(async () => 'scheduled'),
      track: vi.fn(),
      logger: { info: vi.fn(), error: vi.fn() },
      now: () => NOW,
    };

    expect(await refreshTokenIfNeededWith(deps, 'row-tumblr')).toBe('unauthorized');
    expect(order).toEqual(['release', 'report']);
    expect(reportBroken).toHaveBeenCalledWith(candidate, error);
  });

  it('polls a held lease with capped exponential backoff for 16 attempts', async () => {
    const candidate = tumblrCandidate();
    const delays: number[] = [];
    const acquireLease = vi.fn(async () => false);
    const logger = { info: vi.fn(), error: vi.fn() };
    const deps: TokenRefreshDeps = {
      store: {
        listExpiring: vi.fn(async (providers) => (providers.includes('tumblr') ? [candidate] : [])),
        saveRefreshed: vi.fn<TokenRefreshStore['saveRefreshed']>(async () => 'saved'),
        acquireLease,
      },
      refreshers: {
        instagram: vi.fn(async () => ({ accessToken: 'ig', expiresInSeconds: 100 })),
        threads: vi.fn(async () => ({ accessToken: 'th', expiresInSeconds: 100 })),
        tumblr: vi.fn(async () => ({ accessToken: 'new', refreshToken: 'r2', expiresInSeconds: 2_520 })),
        youtube: vi.fn(async () => ({ accessToken: 'yt', expiresInSeconds: 100 })),
        facebook: vi.fn(async () => ({ accessToken: 'fb', expiresInSeconds: 100 })),
        pinterest: vi.fn(async () => ({ accessToken: 'pin', expiresInSeconds: 100 })),
        fanvue: vi.fn(async () => ({ accessToken: 'fv', expiresInSeconds: 100 })),
        blogger: vi.fn(async () => ({ accessToken: 'bl', expiresInSeconds: 100 })),
        linkedin: vi.fn(async () => ({ accessToken: 'li', expiresInSeconds: 100 })),
      },
      isUnauthorized: isUnauthorizedError,
      reportBroken: vi.fn(async () => undefined),
      rearm: vi.fn(async () => 'scheduled'),
      track: vi.fn(),
      logger,
      now: () => NOW,
      wait: async (ms) => {
        delays.push(ms);
      },
    };

    expect(await refreshTokenIfNeededWith(deps, 'row-tumblr')).toBe('skipped');
    expect(acquireLease).toHaveBeenCalledTimes(16);
    expect(delays).toEqual([100, 200, 400, 800, 1600, ...Array.from({ length: 10 }, () => 2000)]);
    expect(logger.info).toHaveBeenCalledWith('[token-refresh] account is being refreshed by another run', {
      provider: 'tumblr',
      account_id: 'blog-uuid-1',
    });
  });
});
