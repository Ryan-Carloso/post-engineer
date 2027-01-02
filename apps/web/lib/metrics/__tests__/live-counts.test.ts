import { describe, expect, it, vi } from 'vitest';
import { AccountNotFoundError, BloggerError, DevtoError, FacebookError, TumblrError } from '@/lib/errors';
import {
  dispatchRefresh,
  LIVE_MAX_POSTS,
  liveKey,
  liveTargets,
  readLiveCounts,
  runWithinBudget,
  viewsPerDay,
  type LiveCountsDeps,
  type LivePost,
  type LiveReading,
  type LiveTarget,
} from '../live-counts';

function post(id: string, provider = 'youtube', accountId = 'yt'): LivePost {
  const outcome = provider === 'youtube'
    ? { provider, accountId, status: 'published', videoUrl: `https://www.youtube.com/shorts/${id}vid` }
    : { provider, accountId, status: 'published', postId: `${id}ext` };
  return { id, personaId: null, publishedAt: '2026-12-01T00:00:00.000Z', outcomes: [outcome] };
}

function makeDeps(options: { claimed?: (targets: LiveTarget[]) => string[]; readings?: LiveReading[]; clock?: () => Date } = {}): LiveCountsDeps & {
  fetched: string[];
} {
  const fetched: string[] = [];
  const saved: LiveReading[] = [...(options.readings ?? [])];
  return {
    fetched,
    claim: vi.fn(async (_userId: string, targets: LiveTarget[]) => new Set(
      (options.claimed ?? ((all) => all.map(liveKey)))(targets),
    )),
    readLatest: vi.fn(async () => saved),
    fetchCounters: vi.fn(async (_userId, target) => {
      fetched.push(target.externalId);
      return { views: 100, likes: 5, comments: 1, saves: null };
    }),
    resolveTarget: vi.fn(async (_userId, target) => target),
    save: vi.fn(async (_userId, target, counters, at) => {
      saved.push({ ...target, ...counters, fetchedAt: at.toISOString() } as LiveReading);
    }),
    deferRefresh: vi.fn(async () => undefined),
    now: options.clock ?? (() => new Date('2026-12-11T00:00:00.000Z')),
    logger: { warn: vi.fn(), info: vi.fn() },
  };
}

describe('readLiveCounts', () => {
  it('fetches only the targets the store claimed as older than an hour and reuses the rest', async () => {
    const fresh: LiveReading = {
      postId: 'b', provider: 'youtube', accountId: 'yt', externalId: 'bvid',
      views: 7, likes: 0, comments: 0, saves: null, fetchedAt: '2026-12-10T23:30:00.000Z',
    };
    const deps = makeDeps({ claimed: (targets) => targets.filter((t) => t.postId === 'a').map(liveKey), readings: [fresh] });
    const live = await readLiveCounts(deps, 'user-1', [post('a'), post('b')]);
    expect(deps.fetched).toEqual(['avid']);
    expect(live.map((row) => [row.postId, row.views])).toEqual([['a', 100], ['b', 7]]);
    expect(live[0].fetchedAt).toBe('2026-12-11T00:00:00.000Z');
    expect(live[0].viewsPerDay).toBe(10);
  });

  it('reads at most 50 posts', async () => {
    const deps = makeDeps();
    const posts = Array.from({ length: LIVE_MAX_POSTS + 10 }, (_, index) => post(`p${index}`));
    const live = await readLiveCounts(deps, 'user-1', posts);
    expect(live).toHaveLength(LIVE_MAX_POSTS);
    expect(vi.mocked(deps.claim).mock.calls[0][1]).toHaveLength(LIVE_MAX_POSTS);
  });

  it('applies the provider and account filter and keeps a reading that failed as empty', async () => {
    const deps = makeDeps();
    vi.mocked(deps.fetchCounters).mockRejectedValueOnce(new Error('quota'));
    const live = await readLiveCounts(deps, 'user-1', [post('a'), post('b', 'youtube', 'other'), post('c', 'tiktok', 'tt')], {
      provider: 'youtube', accountId: 'yt',
    });
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ postId: 'a', views: null, fetchedAt: null, viewsPerDay: null });
    expect(deps.logger.warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ provider: 'youtube' }));
  });

  it('logs permanently unavailable Facebook insights at info level, not as a warning', async () => {
    const deps = makeDeps();
    vi.mocked(deps.fetchCounters).mockRejectedValueOnce(new FacebookError(
      'FACEBOOK_INSIGHTS_FAILED: (#200) read_insights permission missing',
      400,
      200,
    ));
    const live = await readLiveCounts(deps, 'user-1', [post('a', 'facebook', '111')]);
    expect(live[0]).toMatchObject({ postId: 'a', views: null, fetchedAt: null });
    expect(deps.logger.info).toHaveBeenCalledWith('[metrics-live] live count skipped: insights not available for this post/account', {
      postId: 'a',
      provider: 'facebook',
      account_id: '111',
      externalId: 'aext',
      status: 400,
      metaCode: 200,
      metaSubcode: undefined,
    });
    expect(deps.logger.warn).not.toHaveBeenCalled();
    expect(deps.deferRefresh).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ postId: 'a', provider: 'facebook', accountId: '111', externalId: 'aext' }),
      new Date('2026-12-18T00:00:00.000Z'),
    );
  });

  it('logs a dead Dev.to key at info level and defers the next refresh by a week', async () => {
    const deps = makeDeps();
    vi.mocked(deps.fetchCounters).mockRejectedValueOnce(new DevtoError(
      'invalid_credentials',
      'Dev.to rejected the API key (401).',
      401,
    ));
    const live = await readLiveCounts(deps, 'user-1', [post('a', 'devto', '4332078')]);
    expect(live[0]).toMatchObject({ postId: 'a', views: null, fetchedAt: null });
    expect(deps.logger.info).toHaveBeenCalledWith('[metrics-live] live count skipped: credential rejected by the provider', {
      postId: 'a',
      provider: 'devto',
      account_id: '4332078',
      externalId: 'aext',
      status: 401,
      metaCode: undefined,
      metaSubcode: undefined,
    });
    expect(deps.logger.warn).not.toHaveBeenCalled();
    expect(deps.deferRefresh).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ postId: 'a', provider: 'devto', accountId: '4332078', externalId: 'aext' }),
      new Date('2026-12-18T00:00:00.000Z'),
    );
  });

  it('logs a gone account at info level and defers the next refresh by a week', async () => {
    const deps = makeDeps();
    vi.mocked(deps.fetchCounters).mockRejectedValueOnce(new AccountNotFoundError('Social account not found for devto/4332078'));
    await readLiveCounts(deps, 'user-1', [post('a', 'devto', '4332078')]);
    expect(deps.logger.info).toHaveBeenCalledWith('[metrics-live] live count skipped: account no longer exists', {
      postId: 'a',
      provider: 'devto',
      account_id: '4332078',
      externalId: 'aext',
      status: undefined,
      metaCode: undefined,
      metaSubcode: undefined,
    });
    expect(deps.logger.warn).not.toHaveBeenCalled();
    expect(deps.deferRefresh).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ postId: 'a', provider: 'devto', accountId: '4332078', externalId: 'aext' }),
      new Date('2026-12-18T00:00:00.000Z'),
    );
  });

  it('logs the Facebook Pages-Access permission rejection at info level and defers the next refresh', async () => {
    const deps = makeDeps();
    vi.mocked(deps.fetchCounters).mockRejectedValueOnce(new FacebookError(
      "FACEBOOK_INSIGHTS_FAILED: (#10) To use 'Page Public Content Access' feature. Refer to https://developers.facebook.com/docs/apps/review/login-permissions#manage-pages and https://developers.facebook.com/docs/apps/review/feature#reference-PAGES_ACCESS for details.",
      400,
      10,
    ));
    await readLiveCounts(deps, 'user-1', [post('a', 'facebook', '111')]);
    expect(deps.logger.info).toHaveBeenCalledWith('[metrics-live] live count skipped: insights not available for this post/account', {
      postId: 'a',
      provider: 'facebook',
      account_id: '111',
      externalId: 'aext',
      status: 400,
      metaCode: 10,
      metaSubcode: undefined,
    });
    expect(deps.logger.warn).not.toHaveBeenCalled();
    expect(deps.deferRefresh).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ postId: 'a', provider: 'facebook', accountId: '111', externalId: 'aext' }),
      new Date('2026-12-18T00:00:00.000Z'),
    );
  });

  it('logs a post gone from the provider at info level and defers the next refresh by a week', async () => {
    const deps = makeDeps();
    vi.mocked(deps.fetchCounters).mockRejectedValueOnce(new TumblrError(
      'api_error',
      'Tumblr blog API endpoint was not found. Check the blog URL or reconnect the blog.',
      404,
    ));
    const live = await readLiveCounts(deps, 'user-1', [post('a', 'tumblr', 't:blog')]);
    expect(live[0]).toMatchObject({ postId: 'a', views: null, fetchedAt: null });
    expect(deps.logger.info).toHaveBeenCalledWith('[metrics-live] live count skipped: post no longer exists on the provider', {
      postId: 'a',
      provider: 'tumblr',
      account_id: 't:blog',
      externalId: 'aext',
      status: 404,
      metaCode: undefined,
      metaSubcode: undefined,
    });
    expect(deps.logger.warn).not.toHaveBeenCalled();
    expect(deps.deferRefresh).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ postId: 'a', provider: 'tumblr', accountId: 't:blog', externalId: 'aext' }),
      new Date('2026-12-18T00:00:00.000Z'),
    );
  });

  it('warns instead of throwing when the media-gone backoff write fails', async () => {
    const deps = makeDeps();
    vi.mocked(deps.fetchCounters).mockRejectedValueOnce(new TumblrError('api_error', 'gone', 404));
    vi.mocked(deps.deferRefresh).mockRejectedValueOnce(new Error('backoff down'));
    const live = await readLiveCounts(deps, 'user-1', [post('a', 'tumblr', 't:blog')]);
    expect(live[0]).toMatchObject({ postId: 'a', views: null });
    expect(deps.logger.warn).toHaveBeenCalledWith('[metrics-live] permanent-failure backoff write failed', {
      postId: 'a',
      provider: 'tumblr',
      account_id: 't:blog',
      externalId: 'aext',
      status: 404,
      metaCode: undefined,
      metaSubcode: undefined,
      error: 'backoff down',
    });
  });

  it('warns with the target identity when resolving the target fails', async () => {
    const deps = makeDeps();
    vi.mocked(deps.resolveTarget).mockRejectedValueOnce(new BloggerError('transient', 'down', 500));
    await readLiveCounts(deps, 'user-1', [post('a', 'blogger', 'blog-1')]);
    expect(deps.logger.warn).toHaveBeenCalledWith('[metrics-live] live count not read', {
      postId: 'a',
      provider: 'blogger',
      account_id: 'blog-1',
      externalId: 'aext',
      status: 500,
      metaCode: undefined,
      metaSubcode: undefined,
      error: 'down',
    });
  });

  it('warns with the account, external id and status when a live count read fails', async () => {
    const deps = makeDeps();
    vi.mocked(deps.fetchCounters).mockRejectedValueOnce(new BloggerError(
      'transient',
      'Blogger is temporarily unavailable. Try again shortly.',
      500,
    ));
    await readLiveCounts(deps, 'user-1', [post('a', 'blogger', 'blog-1')]);
    expect(deps.logger.warn).toHaveBeenCalledWith('[metrics-live] live count not read', {
      postId: 'a',
      provider: 'blogger',
      account_id: 'blog-1',
      externalId: 'aext',
      status: 500,
      metaCode: undefined,
      metaSubcode: undefined,
      error: 'Blogger is temporarily unavailable. Try again shortly.',
    });
    expect(deps.deferRefresh).not.toHaveBeenCalled();
  });

  it('warns with the Meta code and subcode when a transient live count read fails', async () => {
    const deps = makeDeps();
    vi.mocked(deps.fetchCounters).mockRejectedValueOnce(new FacebookError(
      'FACEBOOK_INSIGHTS_FAILED: (#2) Service temporarily unavailable',
      500,
      2,
      123,
    ));
    await readLiveCounts(deps, 'user-1', [post('a', 'facebook', '111')]);
    expect(deps.logger.warn).toHaveBeenCalledWith('[metrics-live] live count not read', {
      postId: 'a',
      provider: 'facebook',
      account_id: '111',
      externalId: 'aext',
      status: 500,
      metaCode: 2,
      metaSubcode: 123,
      error: 'FACEBOOK_INSIGHTS_FAILED: (#2) Service temporarily unavailable',
    });
    expect(deps.deferRefresh).not.toHaveBeenCalled();
  });

  it('does not read when no post has a measurable target', async () => {
    const deps = makeDeps();
    expect(await readLiveCounts(deps, 'user-1', [{ id: 'x', personaId: null, publishedAt: '2026-12-01', outcomes: [] }])).toEqual([]);
    expect(deps.claim).not.toHaveBeenCalled();
  });

  it('returns the cached readings and hands the claimed refresh to the scheduler in the background', async () => {
    const cached: LiveReading = {
      postId: 'a', provider: 'youtube', accountId: 'yt', externalId: 'avid',
      views: 7, likes: 0, comments: 0, saves: null, fetchedAt: '2026-12-10T23:30:00.000Z',
    };
    const deps = makeDeps({ readings: [cached] });
    const scheduled: Array<() => Promise<void>> = [];
    const live = await readLiveCounts(deps, 'user-1', [post('a')], { provider: null, accountId: null }, {
      refresh: 'background',
      schedule: (task) => scheduled.push(task),
    });
    expect(live.map((row) => [row.postId, row.views])).toEqual([['a', 7]]);
    expect(scheduled).toHaveLength(1);
    expect(deps.fetched).toEqual([]);
    await scheduled[0]();
    expect(deps.fetched).toEqual(['avid']);
  });
});

describe('dispatchRefresh', () => {
  it('awaits the refresh inline by default', async () => {
    const refresh = vi.fn(async () => undefined);
    await dispatchRefresh(refresh, {});
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('hands the refresh to the scheduler in the background without running it', async () => {
    const refresh = vi.fn(async () => undefined);
    const schedule = vi.fn();
    await dispatchRefresh(refresh, { refresh: 'background', schedule });
    expect(schedule).toHaveBeenCalledWith(refresh);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('runs the refresh without a scheduler when none is given', async () => {
    const refresh = vi.fn(async () => undefined);
    await dispatchRefresh(refresh, { refresh: 'background' });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe('liveTargets', () => {
  it('drops duplicate targets', () => {
    const one = post('a');
    expect(liveTargets([one, one])).toHaveLength(1);
  });
});

describe('viewsPerDay', () => {
  it('divides by the age in days with a floor of one day', () => {
    expect(viewsPerDay(30, '2026-12-01T00:00:00.000Z', '2026-12-04T00:00:00.000Z')).toBe(10);
    expect(viewsPerDay(30, '2026-12-01T00:00:00.000Z', '2026-12-01T06:00:00.000Z')).toBe(30);
    expect(viewsPerDay(null, '2026-12-01T00:00:00.000Z', '2026-12-04T00:00:00.000Z')).toBeNull();
    expect(viewsPerDay(5, '2026-12-01T00:00:00.000Z', null)).toBeNull();
    expect(viewsPerDay(5, 'nope', '2026-12-04T00:00:00.000Z')).toBeNull();
  });
});

describe('runWithinBudget', () => {
  it('starts no work once the budget is spent', async () => {
    let now = 0;
    const work = vi.fn(async () => { now += 30_000; });
    const started = await runWithinBudget([1, 2, 3, 4, 5, 6, 7, 8], work, {
      now: () => new Date(now), startedAt: new Date(0), budgetMs: 45_000, concurrency: 2,
    });
    expect(started).toBe(2);
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('stops waiting at the deadline', async () => {
    vi.useFakeTimers();
    const pending = runWithinBudget([1, 2], () => new Promise<void>(() => undefined), {
      now: () => new Date(0), startedAt: new Date(0), budgetMs: 1_000, concurrency: 1,
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await pending).toBe(1);
    vi.useRealTimers();
  });
});
