import { describe, it, expect, vi } from 'vitest';
import {
  refreshExpiringSocialTokens,
  refreshTokenIfNeededWith,
  TOKEN_REFRESH_BATCH_LIMIT,
  TOKEN_REFRESH_FAILED_EVENT,
  TOKEN_REFRESH_PROVIDERS,
  TOKEN_REFRESH_WINDOW_MS,
  BLOGGER_TOKEN_REFRESH_WINDOW_MS,
  TUMBLR_TOKEN_REFRESH_WINDOW_MS,
  tokenRefreshWindowMs,
  type SaveRefreshedResult,
  type TokenRefreshCandidate,
  type TokenRefreshDeps,
  type TokenRefreshProvider,
} from '@/lib/social-token-refresh';
import { ThreadsError, InstagramApiError } from '@/lib/errors';
import { isUnauthorizedError } from '@/lib/account-break';

const NOW = new Date('2026-11-17T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function candidate(overrides: Partial<TokenRefreshCandidate> = {}): TokenRefreshCandidate {
  return {
    id: 'row-1',
    userId: '11111111-1111-4111-8111-111111111111',
    provider: 'instagram',
    providerAccountId: 'ig-1',
    tokens: { access_token: 'old-token', token_type: 'bearer', expiry_date: NOW.getTime() + 86_400_000 },
    updatedAt: '2026-09-18T12:00:00.123456+00:00',
    ...overrides,
  };
}

function makeDeps(candidates: TokenRefreshCandidate[], save: SaveRefreshedResult = 'saved') {
  const listExpiring = vi.fn(async (
    providers: readonly TokenRefreshProvider[],
    _after: Date | null,
    _before: Date,
    limit: number,
    onlyId?: string,
  ) => candidates
    .filter((candidate) => providers.includes(candidate.provider))
    .filter((candidate) => onlyId === undefined || candidate.id === onlyId)
    .slice(0, limit));
  const saveRefreshed = vi.fn(async () => save);
  const youtube = vi.fn(async () => ({ accessToken: 'new-yt-token', expiresInSeconds: 3600 }));
  const instagram = vi.fn(async (): Promise<{ accessToken: string; refreshToken?: string; expiresInSeconds: number | null }> => ({ accessToken: 'new-ig-token', expiresInSeconds: 5_184_000 }));
  const threads = vi.fn(async () => ({ accessToken: 'new-th-token', expiresInSeconds: 5_184_000 }));
  const linkedin = vi.fn(async (): Promise<{ accessToken: string; refreshToken?: string; refreshTokenExpiresAt?: number; expiresInSeconds: number }> => ({ accessToken: 'new-li-token', expiresInSeconds: 5_184_000 }));
  const blogger = vi.fn(async (): Promise<{ accessToken: string; refreshToken?: string; expiresInSeconds: number }> => ({ accessToken: 'new-bg-token', expiresInSeconds: 3600 }));
  const facebook = vi.fn(async (): Promise<{ accessToken: string; refreshToken?: string; expiresInSeconds: number | null }> => ({ accessToken: 'new-fb-page-token', refreshToken: 'new-fb-user-token', expiresInSeconds: 5_184_000 }));
  const pinterest = vi.fn(async () => ({ accessToken: 'new-pin-token', refreshToken: 'new-pin-refresh', expiresInSeconds: 2_592_000 }));
  const fanvue = vi.fn(async () => ({ accessToken: 'new-fv-token', refreshToken: 'new-fv-refresh', expiresInSeconds: 3600 }));
  const tumblr = vi.fn(async () => ({
    accessToken: 'new-tu-token',
    refreshToken: 'new-tu-refresh',
    expiresInSeconds: 2_520,
  }));
  const reportBroken = vi.fn(async () => undefined);
  const rearm = vi.fn(async () => 'scheduled');
  const track = vi.fn();
  const logger = { info: vi.fn(), error: vi.fn() };
  const deps: TokenRefreshDeps = {
    store: { listExpiring, saveRefreshed },
    refreshers: { youtube, instagram, linkedin, threads, facebook, pinterest, fanvue, tumblr, blogger },
    isUnauthorized: isUnauthorizedError,
    reportBroken,
    rearm,
    track,
    logger,
    now: () => NOW,
  };
  return { deps, listExpiring, saveRefreshed, youtube, instagram, linkedin, threads, facebook, pinterest, fanvue, tumblr, blogger, reportBroken, rearm, track, logger };
}

describe('refreshExpiringSocialTokens', () => {
  it('lists each provider tokens that expire inside its own window, one past the batch limit', async () => {
    const { deps, listExpiring } = makeDeps([]);
    await refreshExpiringSocialTokens(deps);
    const windows: Array<[string, number]> = [
      ['youtube', BLOGGER_TOKEN_REFRESH_WINDOW_MS],
      ['instagram', TOKEN_REFRESH_WINDOW_MS],
      ['linkedin', TOKEN_REFRESH_WINDOW_MS],
      ['threads', TOKEN_REFRESH_WINDOW_MS],
      ['facebook', TOKEN_REFRESH_WINDOW_MS],
      ['pinterest', TOKEN_REFRESH_WINDOW_MS],
      ['fanvue', BLOGGER_TOKEN_REFRESH_WINDOW_MS],
      ['tumblr', TUMBLR_TOKEN_REFRESH_WINDOW_MS],
      ['blogger', BLOGGER_TOKEN_REFRESH_WINDOW_MS],
    ];
    windows.forEach(([provider, windowMs], index) => {
      expect(listExpiring).toHaveBeenNthCalledWith(
        index + 1,
        [provider],
        null,
        new Date(NOW.getTime() + windowMs),
        TOKEN_REFRESH_BATCH_LIMIT + 1,
      );
    });
    expect(TOKEN_REFRESH_PROVIDERS).toEqual(['youtube', 'instagram', 'linkedin', 'threads', 'facebook', 'pinterest', 'fanvue', 'tumblr', 'blogger']);
  });

  it('returns the shorter refresh window only for Blogger and Tumblr', () => {
    expect(tokenRefreshWindowMs('blogger')).toBe(BLOGGER_TOKEN_REFRESH_WINDOW_MS);
    expect(tokenRefreshWindowMs('tumblr')).toBe(TUMBLR_TOKEN_REFRESH_WINDOW_MS);
    expect(tokenRefreshWindowMs('instagram')).toBe(TOKEN_REFRESH_WINDOW_MS);
    expect(tokenRefreshWindowMs(null)).toBe(TOKEN_REFRESH_WINDOW_MS);
  });

  it('refreshes each token with its provider payload and stores the new token and expiry, keeping the other fields', async () => {
    const ig = candidate();
    const th = candidate({ id: 'row-2', provider: 'threads', providerAccountId: 'th-1', tokens: { access_token: 'old-th' } });
    const { deps, instagram, threads, saveRefreshed } = makeDeps([ig, th]);

    const report = await refreshExpiringSocialTokens(deps);

    expect(instagram).toHaveBeenCalledWith(ig.tokens, ig);
    expect(threads).toHaveBeenCalledWith(th.tokens, th);
    const expiresAt = new Date(NOW.getTime() + 5_184_000 * 1000);
    expect(saveRefreshed).toHaveBeenNthCalledWith(
      1,
      ig,
      { access_token: 'new-ig-token', token_type: 'bearer', expiry_date: expiresAt.getTime() },
      expiresAt,
    );
    expect(saveRefreshed).toHaveBeenNthCalledWith(
      2,
      th,
      { access_token: 'new-th-token', expiry_date: expiresAt.getTime() },
      expiresAt,
    );
    expect(report).toEqual({ refreshed: 2, failed: 0, unauthorized: 0, skipped: 0, truncated: false });
  });

  it('refreshes a Blogger token with its refresh payload, merges rotation and re-arms with the Blogger provider', async () => {
    const blogger = candidate({
      id: 'row-bg',
      provider: 'blogger',
      providerAccountId: 'blog-1',
      tokens: { access_token: 'old-bg', refresh_token: 'bg-refresh', token_type: 'Bearer', scope: 'https://www.googleapis.com/auth/blogger' },
    });
    const { deps, blogger: refreshBlogger, saveRefreshed, rearm } = makeDeps([blogger]);
    refreshBlogger.mockResolvedValueOnce({ accessToken: 'new-bg', refreshToken: 'bg-refresh-2', expiresInSeconds: 3600 });

    const report = await refreshExpiringSocialTokens(deps);

    expect(refreshBlogger).toHaveBeenCalledWith(blogger.tokens, blogger);
    const expiresAt = new Date(NOW.getTime() + 3600 * 1000);
    expect(saveRefreshed).toHaveBeenCalledWith(
      blogger,
      {
        access_token: 'new-bg',
        refresh_token: 'bg-refresh-2',
        token_type: 'Bearer',
        scope: 'https://www.googleapis.com/auth/blogger',
        expiry_date: expiresAt.getTime(),
      },
      expiresAt,
    );
    expect(rearm).toHaveBeenCalledWith('row-bg', expiresAt, 'blogger');
    expect(report).toEqual({ refreshed: 1, failed: 0, unauthorized: 0, skipped: 0, truncated: false });
  });

  it('stores the rotated LinkedIn refresh credential with its new expiry', async () => {
    const li = candidate({
      id: 'row-li',
      provider: 'linkedin',
      providerAccountId: 'li-1',
      tokens: { access_token: 'old-li', refresh_token: 'li-refresh', refresh_token_expiry_date: NOW.getTime() + 86_400_000, member_urn: 'urn:li:person:li-1' },
    });
    const { deps, linkedin, saveRefreshed, rearm } = makeDeps([li]);
    const refreshExpiresAt = NOW.getTime() + 30_000_000 * 1000;
    linkedin.mockResolvedValueOnce({ accessToken: 'new-li', refreshToken: 'li-refresh-2', refreshTokenExpiresAt: refreshExpiresAt, expiresInSeconds: 5_184_000 });

    const report = await refreshExpiringSocialTokens(deps);

    const expiresAt = new Date(NOW.getTime() + 5_184_000 * 1000);
    expect(saveRefreshed).toHaveBeenCalledWith(
      li,
      {
        access_token: 'new-li',
        refresh_token: 'li-refresh-2',
        refresh_token_expiry_date: refreshExpiresAt,
        member_urn: 'urn:li:person:li-1',
        expiry_date: expiresAt.getTime(),
      },
      expiresAt,
    );
    expect(rearm).toHaveBeenCalledWith('row-li', expiresAt, 'linkedin');
    expect(report).toEqual({ refreshed: 1, failed: 0, unauthorized: 0, skipped: 0, truncated: false });
  });

  it('saves a never-expiring Facebook token with null expiry, strips the stale expiry_date and rearms null', async () => {
    const fb = candidate({
      id: 'row-fb',
      provider: 'facebook',
      providerAccountId: '111',
      tokens: {
        access_token: 'old-page-token',
        refresh_token: 'old-user-token',
        token_type: 'bearer',
        expiry_date: NOW.getTime() + 86_400_000,
      },
      tokenExpiresAt: new Date(NOW.getTime() + 86_400_000).toISOString(),
    });
    const { deps, facebook, saveRefreshed, rearm } = makeDeps([fb]);
    facebook.mockResolvedValueOnce({
      accessToken: 'new-page-token',
      refreshToken: 'new-user-token',
      expiresInSeconds: null,
    });

    const report = await refreshExpiringSocialTokens(deps);

    expect(saveRefreshed).toHaveBeenCalledTimes(1);
    const [, savedTokens, savedExpiresAt] = saveRefreshed.mock.calls[0] as unknown as [
      TokenRefreshCandidate,
      Record<string, unknown>,
      Date | null,
    ];
    expect(savedTokens).toEqual({
      access_token: 'new-page-token',
      refresh_token: 'new-user-token',
      token_type: 'bearer',
    });
    expect('expiry_date' in savedTokens).toBe(false);
    expect(savedExpiresAt).toBeNull();
    expect(rearm).toHaveBeenCalledWith('row-fb', null, 'facebook');
    expect(report).toEqual({ refreshed: 1, failed: 0, unauthorized: 0, skipped: 0, truncated: false });
  });

  it('rejects a null expiry from a non-Facebook provider instead of storing it', async () => {
    const { deps, instagram, saveRefreshed, rearm, logger } = makeDeps([candidate()]);
    instagram.mockResolvedValueOnce({ accessToken: 'new-ig-token', expiresInSeconds: null });

    const report = await refreshExpiringSocialTokens(deps);

    expect(saveRefreshed).not.toHaveBeenCalled();
    expect(rearm).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      '[token-refresh] refresh failed',
      expect.objectContaining({ message: 'instagram token refresh returned an invalid expires_in' }),
      expect.anything(),
    );
    expect(report.failed).toBe(1);
  });

  it('reports an invalidated Meta token (code 190) to the owner and keeps going with the next account', async () => {
    const dead = candidate();
    const healthy = candidate({ id: 'row-2', provider: 'threads', providerAccountId: 'th-1' });
    const { deps, instagram, reportBroken, track, saveRefreshed, logger } = makeDeps([dead, healthy]);
    const error = new InstagramApiError('Error validating access token: The session has been invalidated', 400, undefined, 190);
    instagram.mockRejectedValueOnce(error);

    const report = await refreshExpiringSocialTokens(deps);

    expect(reportBroken).toHaveBeenCalledWith(dead, error);
    expect(track).toHaveBeenCalledWith(TOKEN_REFRESH_FAILED_EVENT, {
      provider: 'instagram',
      account_id: 'ig-1',
      user_id: dead.userId,
      unauthorized: true,
    });
    expect(logger.error).toHaveBeenCalledWith('[token-refresh] refresh failed', error, {
      provider: 'instagram',
      account_id: 'ig-1',
      unauthorized: true,
    });
    expect(saveRefreshed).toHaveBeenCalledTimes(1);
    expect(saveRefreshed).toHaveBeenCalledWith(healthy, expect.anything(), expect.any(Date));
    expect(report).toEqual({ refreshed: 1, failed: 1, unauthorized: 1, skipped: 0, truncated: false });
  });

  it('does not email the owner on a transient failure (it retries on the next run)', async () => {
    const { deps, threads, reportBroken, track } = makeDeps([candidate({ provider: 'threads' })]);
    threads.mockRejectedValueOnce(new ThreadsError('THREADS_TOKEN_REFRESH_FAILED: status 503', 503));

    const report = await refreshExpiringSocialTokens(deps);

    expect(reportBroken).not.toHaveBeenCalled();
    expect(track).toHaveBeenCalledWith(TOKEN_REFRESH_FAILED_EVENT, expect.objectContaining({ unauthorized: false }));
    expect(report).toEqual({ refreshed: 0, failed: 1, unauthorized: 0, skipped: 0, truncated: false });
  });

  it.each([
    ['an empty access token', { accessToken: '', expiresInSeconds: 100 }],
    ['a zero lifetime', { accessToken: 'tok', expiresInSeconds: 0 }],
    ['a NaN lifetime', { accessToken: 'tok', expiresInSeconds: Number.NaN }],
  ])('never stores a refresh answer with %s', async (_label, answer) => {
    const { deps, instagram, saveRefreshed, logger } = makeDeps([candidate()]);
    instagram.mockResolvedValueOnce(answer);

    const report = await refreshExpiringSocialTokens(deps);

    expect(saveRefreshed).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith('[token-refresh] refresh failed', expect.any(Error), expect.anything());
    expect(report.failed).toBe(1);
  });

  it('skips a row whose stored payload has no access token, without calling the provider', async () => {
    const { deps, instagram, logger } = makeDeps([candidate({ tokens: { access_token: '' } })]);

    const report = await refreshExpiringSocialTokens(deps);

    expect(instagram).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith('[token-refresh] stored token has no access_token', null, {
      provider: 'instagram',
      account_id: 'ig-1',
    });
    expect(report).toEqual({ refreshed: 0, failed: 0, unauthorized: 0, skipped: 1, truncated: false });
  });

  it('counts a row that changed during the run (reconnect) as skipped, not refreshed', async () => {
    const { deps, logger } = makeDeps([candidate()], 'row_changed');

    const report = await refreshExpiringSocialTokens(deps);

    expect(logger.info).toHaveBeenCalledWith(
      '[token-refresh] account changed during refresh, kept the newer row',
      { provider: 'instagram', account_id: 'ig-1' },
    );
    expect(report).toEqual({ refreshed: 0, failed: 0, unauthorized: 0, skipped: 1, truncated: false });
  });

  it('processes at most the batch limit and reports the rest as truncated', async () => {
    const many = Array.from({ length: TOKEN_REFRESH_BATCH_LIMIT + 1 }, (_, index) =>
      candidate({ id: `row-${index}`, providerAccountId: `ig-${index}` }),
    );
    const { deps, instagram, logger } = makeDeps(many);

    const report = await refreshExpiringSocialTokens(deps);

    expect(instagram).toHaveBeenCalledTimes(TOKEN_REFRESH_BATCH_LIMIT);
    expect(report.refreshed).toBe(TOKEN_REFRESH_BATCH_LIMIT);
    expect(report.truncated).toBe(true);
    expect(logger.info).toHaveBeenCalledWith(
      '[token-refresh] batch limit reached, the rest waits for the next run',
      { limit: TOKEN_REFRESH_BATCH_LIMIT },
    );
  });

  it('does not report truncation when exactly the batch limit is listed', async () => {
    const exact = Array.from({ length: TOKEN_REFRESH_BATCH_LIMIT }, (_, index) =>
      candidate({ id: `row-${index}` }),
    );
    const { deps, logger } = makeDeps(exact);

    const report = await refreshExpiringSocialTokens(deps);

    expect(report.truncated).toBe(false);
    expect(logger.info).not.toHaveBeenCalled();
  });
});

describe('batch re-arming', () => {
  it('re-arms each refreshed account at its new expiry with its provider, and none for a changed row', async () => {
    const refreshed = makeDeps([candidate()]);
    await refreshExpiringSocialTokens(refreshed.deps);
    expect(refreshed.rearm).toHaveBeenCalledWith('row-1', new Date(NOW.getTime() + 5_184_000 * 1000), 'instagram');

    const changed = makeDeps([candidate()], 'row_changed');
    await refreshExpiringSocialTokens(changed.deps);
    expect(changed.rearm).not.toHaveBeenCalled();
  });
});

describe('refreshTokenIfNeededWith', () => {
  it('reads only that account across refreshable providers with the widest window', async () => {
    const { deps, listExpiring } = makeDeps([]);
    expect(await refreshTokenIfNeededWith(deps, 'row-9')).toBe('not_due');
    expect(listExpiring).toHaveBeenCalledWith(
      TOKEN_REFRESH_PROVIDERS,
      null,
      new Date(NOW.getTime() + TOKEN_REFRESH_WINDOW_MS),
      1,
      'row-9',
    );
  });

  it('refreshes a due account, stores the token and re-arms its alarm', async () => {
    const { deps, saveRefreshed, rearm } = makeDeps([candidate()]);
    expect(await refreshTokenIfNeededWith(deps, 'row-1')).toBe('refreshed');
    expect(saveRefreshed).toHaveBeenCalledTimes(1);
    expect(rearm).toHaveBeenCalledWith('row-1', new Date(NOW.getTime() + 5_184_000 * 1000), 'instagram');
  });

  it('applies the provider window to pre-publish refresh: Tumblr only refreshes inside five minutes', async () => {
    const soonTumblr = candidate({
      provider: 'tumblr',
      tokenExpiresAt: new Date(NOW.getTime() + 15 * 60 * 1000).toISOString(),
    });
    const tumblr = makeDeps([soonTumblr]);
    expect(await refreshTokenIfNeededWith(tumblr.deps, 'row-1')).toBe('not_due');
    expect(tumblr.tumblr).not.toHaveBeenCalled();

    const insideTumblr = candidate({
      provider: 'tumblr',
      tokenExpiresAt: new Date(NOW.getTime() + 3 * 60 * 1000).toISOString(),
    });
    const inside = makeDeps([insideTumblr]);
    expect(await refreshTokenIfNeededWith(inside.deps, 'row-1')).toBe('refreshed');

    const meta = candidate({ tokenExpiresAt: new Date(NOW.getTime() + 9 * DAY).toISOString() });
    const metaDeps = makeDeps([meta]);
    expect(await refreshTokenIfNeededWith(metaDeps.deps, 'row-1')).toBe('refreshed');
  });

  it('waits for the owner alert before answering an unauthorized refresh', async () => {
    const { deps, instagram, reportBroken, rearm } = makeDeps([candidate()]);
    let alerted = false;
    reportBroken.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      alerted = true;
    });
    instagram.mockRejectedValueOnce(new InstagramApiError('Error validating access token', 400, undefined, 190));
    expect(await refreshTokenIfNeededWith(deps, 'row-1')).toBe('unauthorized');
    expect(alerted).toBe(true);
    expect(rearm).not.toHaveBeenCalled();
  });

  it('answers failed for a transient provider error and skipped for a row without a token', async () => {
    const transient = makeDeps([candidate({ provider: 'threads' })]);
    transient.threads.mockRejectedValueOnce(new ThreadsError('THREADS_TOKEN_REFRESH_FAILED: status 503', 503));
    expect(await refreshTokenIfNeededWith(transient.deps, 'row-1')).toBe('failed');
    expect(transient.reportBroken).not.toHaveBeenCalled();

    const empty = makeDeps([candidate({ tokens: { access_token: '' } })]);
    expect(await refreshTokenIfNeededWith(empty.deps, 'row-1')).toBe('skipped');
  });

  it('skips an armed never-expires Facebook account without calling the refresher', async () => {
    const armed = candidate({
      provider: 'facebook',
      providerAccountId: 'page-1',
      tokenExpiresAt: null,
      tokens: { access_token: 'page-token', refresh_token: 'user-token' },
    });
    const { deps, facebook, reportBroken } = makeDeps([armed]);
    expect(await refreshTokenIfNeededWith(deps, 'row-1')).toBe('skipped');
    expect(facebook).not.toHaveBeenCalled();
    expect(reportBroken).not.toHaveBeenCalled();
  });

  it.each([null, '2026-11-20T12:00:00Z'])('never flags a Facebook Page only because no refresh credential is stored (expiry %s)', async (tokenExpiresAt) => {
    const legacy = candidate({
      provider: 'facebook',
      providerAccountId: 'page-1',
      tokenExpiresAt,
      tokens: { access_token: 'legacy-page-token' },
    });
    const { deps, facebook, reportBroken } = makeDeps([legacy]);
    expect(await refreshTokenIfNeededWith(deps, 'row-1')).toBe('skipped');
    expect(facebook).not.toHaveBeenCalled();
    expect(reportBroken).not.toHaveBeenCalled();
  });

  it('still flags a Facebook Page when Facebook itself refuses the stored refresh credential', async () => {
    const expiring = candidate({
      provider: 'facebook',
      providerAccountId: 'page-1',
      tokenExpiresAt: '2026-11-20T12:00:00Z',
      tokens: { access_token: 'page-token', refresh_token: 'user-token' },
    });
    const { deps, facebook, reportBroken } = makeDeps([expiring]);
    const error = Object.assign(new Error('Error validating access token'), { status: 401 });
    facebook.mockRejectedValueOnce(error);
    expect(await refreshTokenIfNeededWith(deps, 'row-1')).toBe('unauthorized');
    expect(reportBroken).toHaveBeenCalledWith(expiring, error);
  });
});
