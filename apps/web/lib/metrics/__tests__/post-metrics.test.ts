import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { findRepoRoot } from '@/test/repo-root';

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { collectPostMetrics, createPostMetricsStore, metricsTargets, youtubeVideoId, MAX_POSTS_PER_RUN, RUN_TIME_BUDGET_MS, type DuePost, type MetricsTarget, type PostMetricsDeps } from '../post-metrics';
import { REOPEN_ROWS_LIMIT } from '../post-metrics-reopen';
import { logger } from '@/lib/logger';
import { SOCIAL_PROVIDERS } from '@/lib/providers/registry';
import { ANALYTICS_STATUSES } from '../metrics-query';
import { FacebookError, InstagramApiError } from '@/lib/errors';

const COUNTERS = { views: 1200, likes: 80, comments: 9, saves: null };
const NO_PROMPT = { promptVersionId: null };


const YT_ENTRY = {
  provider: 'youtube',
  status: 'published',
  accountId: 'yt-acct',
  videoUrl: 'https://www.youtube.com/watch?v=abc123',
};
const IG_ENTRY = { provider: 'instagram', status: 'published', accountId: 'ig-acct', postId: 'media-9' };

function duePost(overrides: Partial<DuePost> = {}): DuePost {
  return {
    id: 'post-1',
    userId: 'user-1',
    publishedAt: '2026-10-18T12:00:00.000Z',
    publishOutcomes: [YT_ENTRY, IG_ENTRY],
    window: '3d',
    collectedKeys: new Set(),
    ...overrides,
  };
}

function deps(overrides: Partial<PostMetricsDeps> = {}): PostMetricsDeps {
  return {
    listDuePosts: vi.fn(async () => [duePost()]),
    fetchCounters: vi.fn(async () => COUNTERS),
    resolveTarget: vi.fn(async (_userId: string, target: MetricsTarget) => target),
    saveMetrics: vi.fn(async () => NO_PROMPT),
    markDone: vi.fn(async () => undefined),
    track: vi.fn(),
    now: () => new Date('2026-10-21T12:00:00.000Z'),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('youtubeVideoId', () => {
  it('reads watch, short-link and shorts URLs', () => {
    expect(youtubeVideoId('https://www.youtube.com/watch?v=abc123')).toBe('abc123');
    expect(youtubeVideoId('https://youtu.be/abc123')).toBe('abc123');
    expect(youtubeVideoId('https://m.youtube.com/shorts/abc123')).toBe('abc123');
  });

  it('returns null for non-YouTube or malformed links', () => {
    expect(youtubeVideoId('https://evil.example/watch?v=abc123')).toBeNull();
    expect(youtubeVideoId('not a url')).toBeNull();
    expect(youtubeVideoId('https://www.youtube.com/channel/x')).toBeNull();
  });
});

const BSKY_ENTRY = { provider: 'bluesky', status: 'published', accountId: 'did:plc:x', postId: 'at://did:plc:x/app.bsky.feed.post/r1' };
const LI_ENTRY = { provider: 'linkedin', status: 'published', accountId: 'li-acct', postId: 'urn:li:share:42' };

describe('metricsTargets', () => {
  it('maps published entries of every provider to their video ids and accounts', () => {
    expect(metricsTargets([YT_ENTRY, IG_ENTRY, BSKY_ENTRY, LI_ENTRY]).targets).toEqual([
      { provider: 'youtube', accountId: 'yt-acct', externalId: 'abc123' },
      { provider: 'instagram', accountId: 'ig-acct', externalId: 'media-9' },
      { provider: 'bluesky', accountId: 'did:plc:x', externalId: 'at://did:plc:x/app.bsky.feed.post/r1' },
      { provider: 'linkedin', accountId: 'li-acct', externalId: 'urn:li:share:42' },
    ]);
  });

  it('extracts a target for every provider in SOCIAL_PROVIDERS', () => {
    const fixtures: Record<string, unknown> = { youtube: YT_ENTRY, instagram: IG_ENTRY, bluesky: BSKY_ENTRY, linkedin: LI_ENTRY, threads: { provider: 'threads', status: 'published', accountId: '42', postId: 'p1' }, facebook: { provider: 'facebook', status: 'published', accountId: '111', postId: 'v1' }, pinterest: { provider: 'pinterest', status: 'published', accountId: 'pin-acct', postId: '1234567890123456' }, '3speak': { provider: '3speak', status: 'published', accountId: 'alice', postId: 'vid-7' }, fanvue: { provider: 'fanvue', status: 'published', accountId: 'fv-acct', postId: 'post-1' }, telegram: { provider: 'telegram', status: 'published', accountId: '-1001234567890', postId: '42' }, tumblr: { provider: 'tumblr', status: 'published', accountId: 'blog-uuid', postId: '123456' }, ghost: { provider: 'ghost', status: 'published', accountId: 'ghost-acct', postId: 'post-1', url: 'https://blog.example.com/post-1/' }, wordpress: { provider: 'wordpress', status: 'published', accountId: 'site:1', postId: '55' }, blogger: { provider: 'blogger', status: 'published', accountId: 'blog-1', postId: 'post-9' }, mastodon: { provider: 'mastodon', status: 'published', accountId: 'mastodon.social:1', postId: '99' }, devto: { provider: 'devto', status: 'published', accountId: 'devto-acct', postId: 'https://dev.to/x' }, hashnode: { provider: 'hashnode', status: 'published', accountId: 'pub-1', postId: 'post-9', permalink: 'https://blog.example/post-9' } };
    for (const provider of SOCIAL_PROVIDERS) {
      const { targets } = metricsTargets([fixtures[provider]]);
      expect(targets.map((target) => target.provider), provider).toEqual([provider]);
    }
  });

  it('reads a Facebook post the network published on its own schedule once it is confirmed', () => {
    const native = { network: 'facebook', remoteId: 'reel-1', status: 'confirmed' };
    const entry = { provider: 'facebook', status: 'published', accountId: '111', native };
    expect(metricsTargets([entry]).targets).toEqual([{ provider: 'facebook', accountId: '111', externalId: 'reel-1' }]);
    expect(metricsTargets([{ ...entry, postId: 'v1' }]).targets[0]?.externalId).toBe('v1');
    expect(metricsTargets([{ ...entry, native: { ...native, status: 'scheduled' } }]).targets).toEqual([]);
    expect(metricsTargets([{ ...entry, native: null }]).targets).toEqual([]);
  });

  it('skips failed entries and entries without an account', () => {
    expect(
      metricsTargets([{ ...YT_ENTRY, status: 'failed' }, { ...IG_ENTRY, accountId: undefined }, null]),
    ).toEqual({ targets: [], unknownProviders: [] });
  });

  it('reports providers it does not know instead of dropping them', () => {
    expect(metricsTargets([{ provider: 'tiktok', status: 'published', accountId: 'a', postId: 'p' }])).toEqual({
      targets: [],
      unknownProviders: ['tiktok'],
    });
  });
});

describe('post_metrics provider check (migrations 034, 049, 050 and 052)', () => {
  function listedProviders(file: string): string[] {
    const sql = readFileSync(join(findRepoRoot(import.meta.url), 'supabase/migrations', file), 'utf8');
    const line = sql.split('\n').find((candidate) => candidate.includes('check (provider in'));
    return (line ?? '').split("'").filter((_, index) => index % 2 === 1);
  }

  it('034 allows the five providers supported when it shipped', () => {
    expect(listedProviders('034_threads-provider.sql').sort()).toEqual(['bluesky', 'instagram', 'linkedin', 'threads', 'youtube']);
  });

  it('049 allows the six providers supported when it shipped', () => {
    expect(listedProviders('049_facebook-provider.sql').sort()).toEqual(['bluesky', 'facebook', 'instagram', 'linkedin', 'threads', 'youtube']);
  });

  it('050 allows exactly the seven providers it shipped with', () => {
    expect(listedProviders('050_pinterest-provider.sql').sort()).toEqual(['bluesky', 'facebook', 'instagram', 'linkedin', 'pinterest', 'threads', 'youtube']);
  });

  it('052 allows exactly the eight providers it shipped with', () => {
    expect(listedProviders('052_threespeak-provider.sql').sort()).toEqual(['3speak', 'bluesky', 'facebook', 'instagram', 'linkedin', 'pinterest', 'threads', 'youtube']);
  });

  it('053 allows exactly the nine providers it shipped with', () => {
    expect(listedProviders('053_rumble-provider.sql').sort()).toEqual(['3speak', 'bluesky', 'facebook', 'instagram', 'linkedin', 'pinterest', 'rumble', 'threads', 'youtube']);
  });

  it('057 allows exactly the ten providers it shipped with', () => {
    expect(listedProviders('057_fanvue-provider.sql').sort()).toEqual(['3speak', 'bluesky', 'facebook', 'fanvue', 'instagram', 'linkedin', 'pinterest', 'rumble', 'threads', 'youtube']);
  });

  it('071 allows exactly the eleven providers it shipped with', () => {
    expect(listedProviders('071_telegram-provider.sql').sort()).toEqual(['3speak', 'bluesky', 'facebook', 'fanvue', 'instagram', 'linkedin', 'pinterest', 'rumble', 'telegram', 'threads', 'youtube']);
  });

  it('160 allows exactly the eighteen measured providers and keeps kick on social accounts', () => {
    const sql = readFileSync(join(findRepoRoot(import.meta.url), 'supabase/migrations', '160_hashnode-provider.sql'), 'utf8');
    const checks = sql
      .split('\n')
      .filter((candidate) => candidate.includes('check (provider in'))
      .map((line) => line.split("'").filter((_, index) => index % 2 === 1).sort());
    const measured = ['3speak', 'blogger', 'bluesky', 'devto', 'facebook', 'fanvue', 'ghost', 'hashnode', 'instagram', 'linkedin', 'mastodon', 'pinterest', 'rumble', 'telegram', 'threads', 'tumblr', 'wordpress', 'youtube'];
    expect(checks).toHaveLength(3);
    expect([...checks[0] ?? []]).toEqual([...measured, 'kick'].sort());
    expect(checks[1]).toEqual(measured);
    expect(checks[2]).toEqual(measured);
  });
});

describe('collectPostMetrics', () => {
  it('snapshots every published video of a due post and tracks it', async () => {
    const d = deps();
    const report = await collectPostMetrics(d);

    expect(report).toEqual({ checked: 1, recorded: 2, errors: [], truncated: false });
    expect(d.listDuePosts).toHaveBeenCalledWith(new Date('2026-10-21T12:00:00.000Z'), MAX_POSTS_PER_RUN + 1);
    expect(d.saveMetrics).toHaveBeenCalledWith({
      postId: 'post-1',
      userId: 'user-1',
      window: '3d',
      provider: 'youtube',
      accountId: 'yt-acct',
      externalId: 'abc123',
      ageSeconds: 259_200,
      ...COUNTERS,
    });
    expect(d.track).toHaveBeenCalledWith('post_metrics_collected', {
      post_id: 'post-1',
      user_id: 'user-1',
      provider: 'instagram',
      window: '3d',
      ...COUNTERS,
      engaged_views: null,
      analytics_status: null,
      prompt_version_id: null,
      prompt_ref: null,
    });
  });

  it('tags the event with the prompt version the snapshot carries', async () => {
    const d = deps({
      saveMetrics: vi.fn(async () => ({ promptVersionId: 'version-7', promptRef: 'official:test@sha256:0000000000000000000000000000000000000000000000000000000000000000' })),
    });
    await collectPostMetrics(d);
    expect(d.track).toHaveBeenCalledWith('post_metrics_collected', expect.objectContaining({
      prompt_version_id: 'version-7',
      prompt_ref: 'official:test@sha256:0000000000000000000000000000000000000000000000000000000000000000',
    }));
  });

  it('passes the window and clock to the fetcher and tracks only retention counts and status', async () => {
    const retention = {
      status: 'ok' as const, analyticsViews: 1000, engagedViews: 640, averageViewDurationSeconds: 21.4,
      averageViewPercentage: 78.2, contentType: 'SHORTS', startDate: '2026-10-20', endDate: '2026-10-21',
    };
    const d = deps({
      listDuePosts: vi.fn(async () => [duePost({ window: '28d' })]),
      fetchCounters: vi.fn(async () => ({ ...COUNTERS, retention })),
    });
    await collectPostMetrics(d);

    expect(d.fetchCounters).toHaveBeenCalledWith('user-1', expect.objectContaining({ provider: 'youtube' }), {
      window: '28d',
      now: new Date('2026-10-21T12:00:00.000Z'),
    });
    expect(d.saveMetrics).toHaveBeenCalledWith(expect.objectContaining({ window: '28d', retention }));
    const tracked = vi.mocked(d.track).mock.calls[0]?.[1];
    expect(tracked).toMatchObject({ engaged_views: 640, analytics_status: 'ok', window: '28d' });
    expect(tracked).not.toHaveProperty('retention');
  });

  it('reports an unknown provider as an error and still snapshots the known ones', async () => {
    const d = deps({ listDuePosts: vi.fn(async () => [duePost({ publishOutcomes: [YT_ENTRY, { provider: 'tiktok', status: 'published', accountId: 'a', postId: 'p' }] })]) });
    const report = await collectPostMetrics(d);

    expect(report.recorded).toBe(1);
    expect(report.errors).toEqual(['post-1/tiktok: unknown provider']);
    expect(logger.warn).toHaveBeenCalledWith('[post-metrics] unknown provider in publish outcomes', { postId: 'post-1', provider: 'tiktok' });
  });

  it('marks the post done for the window once every video is in', async () => {
    const d = deps();
    await collectPostMetrics(d);
    expect(d.markDone).toHaveBeenCalledWith('post-1', '3d');
  });

  it('keeps the post open when the Analytics scope is missing, so a reconnect backfills it', async () => {
    const scopeMissing = {
      status: 'scope_missing' as const,
      analyticsViews: null,
      engagedViews: null,
      averageViewDurationSeconds: null,
      averageViewPercentage: null,
      contentType: null,
      startDate: null,
      endDate: null,
    };
    const d = deps({ fetchCounters: vi.fn(async () => ({ ...COUNTERS, retention: scopeMissing })) });
    await collectPostMetrics(d);

    expect(d.saveMetrics).toHaveBeenCalledWith(expect.objectContaining({ retention: scopeMissing }));
    expect(d.markDone).not.toHaveBeenCalled();
  });

  it('marks a post with nothing to measure done so it stops coming back', async () => {
    const d = deps({ listDuePosts: vi.fn(async () => [duePost({ publishOutcomes: [] })]) });
    const report = await collectPostMetrics(d);
    expect(report.recorded).toBe(0);
    expect(d.markDone).toHaveBeenCalledWith('post-1', '3d');
  });

  it('keeps the post open when a video fails', async () => {
    const d = deps({ fetchCounters: vi.fn().mockRejectedValueOnce(new Error('403')).mockResolvedValueOnce(COUNTERS) });
    await collectPostMetrics(d);
    expect(d.saveMetrics).toHaveBeenCalledTimes(1);
    expect(d.markDone).not.toHaveBeenCalled();
  });

  it('reports a failed mark-done and still finishes the run', async () => {
    const d = deps({
      listDuePosts: vi.fn(async () => [duePost(), duePost({ id: 'post-2' })]),
      markDone: vi.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce(undefined),
    });
    const report = await collectPostMetrics(d);
    expect(report.checked).toBe(2);
    expect(report.errors).toEqual(['post-1: mark done failed']);
    expect(d.markDone).toHaveBeenLastCalledWith('post-2', '3d');
  });

  it('resolves a placeholder YouTube account to the real account before fetching', async () => {
    const resolved: MetricsTarget = { provider: 'youtube', accountId: 'UC-real', externalId: 'abc123' };
    const d = deps({
      listDuePosts: vi.fn(async () => [duePost({ publishOutcomes: [{ ...YT_ENTRY, accountId: 'unknown' }] })]),
      resolveTarget: vi.fn(async () => resolved),
    });
    await collectPostMetrics(d);

    expect(d.resolveTarget).toHaveBeenCalledWith('user-1', { provider: 'youtube', accountId: 'unknown', externalId: 'abc123' });
    expect(d.fetchCounters).toHaveBeenCalledWith('user-1', resolved, { window: '3d', now: new Date('2026-10-21T12:00:00.000Z') });
    expect(d.saveMetrics).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'UC-real' }));
    expect(d.markDone).toHaveBeenCalledWith('post-1', '3d');
  });

  it('skips a target that resolves to nothing and still closes the window', async () => {
    const d = deps({
      listDuePosts: vi.fn(async () => [duePost({ publishOutcomes: [{ ...YT_ENTRY, accountId: 'unknown' }] })]),
      resolveTarget: vi.fn(async () => null),
    });
    const report = await collectPostMetrics(d);

    expect(report).toEqual({ checked: 1, recorded: 0, errors: [], truncated: false });
    expect(d.fetchCounters).not.toHaveBeenCalled();
    expect(d.saveMetrics).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('[post-metrics] snapshot skipped', {
      postId: 'post-1',
      provider: 'youtube',
      externalId: 'abc123',
      account_id: 'unknown',
    });
    expect(d.markDone).toHaveBeenCalledWith('post-1', '3d');
  });

  it('collects the real videos and closes the window when a placeholder target is skipped', async () => {
    const d = deps({
      listDuePosts: vi.fn(async () => [duePost({ publishOutcomes: [{ ...YT_ENTRY, accountId: 'unknown' }, IG_ENTRY] })]),
      resolveTarget: vi.fn(async (_userId: string, target: MetricsTarget) => (target.provider === 'youtube' ? null : target)),
    });
    const report = await collectPostMetrics(d);

    expect(report.recorded).toBe(1);
    expect(d.fetchCounters).toHaveBeenCalledTimes(1);
    expect(d.fetchCounters).toHaveBeenCalledWith('user-1', expect.objectContaining({ provider: 'instagram' }), expect.anything());
    expect(d.markDone).toHaveBeenCalledWith('post-1', '3d');
  });

  it('keeps the post open when resolving a target fails', async () => {
    const d = deps({
      resolveTarget: vi.fn(async (_userId: string, target: MetricsTarget) => {
        if (target.provider === 'youtube') throw new Error('video gone');
        return target;
      }),
    });
    const report = await collectPostMetrics(d);

    expect(report.recorded).toBe(1);
    expect(report.errors).toEqual(['post-1/youtube: snapshot failed']);
    expect(d.markDone).not.toHaveBeenCalled();
  });

  it('only retries the videos not yet collected for the window', async () => {
    const d = deps({ listDuePosts: vi.fn(async () => [duePost({ collectedKeys: new Set(['youtube:abc123']) })]) });
    const report = await collectPostMetrics(d);

    expect(report.recorded).toBe(1);
    expect(d.fetchCounters).toHaveBeenCalledTimes(1);
    expect(d.fetchCounters).toHaveBeenCalledWith('user-1', {
      provider: 'instagram',
      accountId: 'ig-acct',
      externalId: 'media-9',
    }, { window: '3d', now: new Date('2026-10-21T12:00:00.000Z') });
    expect(d.resolveTarget).toHaveBeenCalledTimes(1);
    expect(d.resolveTarget).toHaveBeenCalledWith('user-1', {
      provider: 'instagram',
      accountId: 'ig-acct',
      externalId: 'media-9',
    });
  });

  it('keeps going after one video fails and reports the failure', async () => {
    const fetchCounters = vi
      .fn()
      .mockRejectedValueOnce(new Error('token expired'))
      .mockResolvedValueOnce(COUNTERS);
    const d = deps({ fetchCounters });
    const report = await collectPostMetrics(d);

    expect(report.recorded).toBe(1);
    expect(report.errors).toEqual(['post-1/youtube: snapshot failed']);
    expect(logger.warn).toHaveBeenCalledWith('[post-metrics] snapshot failed', {
      postId: 'post-1',
      provider: 'youtube',
      account_id: 'yt-acct',
      error: 'token expired',
      status: undefined,
      metaCode: undefined,
    });
    expect(d.track).toHaveBeenCalledTimes(1);
  });

  describe('a Facebook Page whose token Facebook refuses', () => {
    const FB_ENTRY = { provider: 'facebook', status: 'published', accountId: 'page-1', postId: 'video-1' };
    const facebookPosts = () => vi.fn(async () => [
      duePost({ publishOutcomes: [FB_ENTRY] }),
      duePost({ id: 'post-2', publishOutcomes: [{ ...FB_ENTRY, postId: 'video-2' }] }),
    ]);

    it('is reported once per run', async () => {
      const refused = new FacebookError('FACEBOOK_INSIGHTS_FAILED: Error validating access token', 400, 190);
      const reportDeadAccount = vi.fn(async () => undefined);
      await collectPostMetrics(deps({
        listDuePosts: facebookPosts(),
        fetchCounters: vi.fn(async () => { throw refused; }),
        reportDeadAccount,
      }));
      expect(reportDeadAccount).toHaveBeenCalledTimes(1);
      expect(reportDeadAccount).toHaveBeenCalledWith('user-1', { provider: 'facebook', accountId: 'page-1', externalId: 'video-1' }, refused);
    });

    it('is not reported for a local 401, a passing failure, or another network', async () => {
      const reportDeadAccount = vi.fn(async () => undefined);
      for (const error of [new FacebookError('no credential stored', 401), new FacebookError('try again', 500)]) {
        await collectPostMetrics(deps({
          listDuePosts: facebookPosts(),
          fetchCounters: vi.fn(async () => { throw error; }),
          reportDeadAccount,
        }));
      }
      await collectPostMetrics(deps({
        listDuePosts: vi.fn(async () => [duePost({ publishOutcomes: [IG_ENTRY] })]),
        fetchCounters: vi.fn(async () => { throw new InstagramApiError('dead', 400, undefined, 190); }),
        reportDeadAccount,
      }));
      expect(reportDeadAccount).not.toHaveBeenCalled();
    });
  });

  it('keeps the post open when the Instagram token is dead and logs it as token dead', async () => {
    const deadToken = new InstagramApiError(
      'Error validating access token: The session has been invalidated',
      400,
      undefined,
      190,
    );
    const d = deps({
      listDuePosts: vi.fn(async () => [duePost({ publishOutcomes: [IG_ENTRY] })]),
      fetchCounters: vi.fn(async () => { throw deadToken; }),
    });
    const report = await collectPostMetrics(d);

    expect(report.recorded).toBe(0);
    expect(report.errors).toEqual(['post-1/instagram: snapshot failed']);
    expect(logger.warn).toHaveBeenCalledWith('[post-metrics] snapshot failed: token dead', {
      postId: 'post-1',
      provider: 'instagram',
      account_id: 'ig-acct',
      error: 'Error validating access token: The session has been invalidated',
      status: 400,
      metaCode: 190,
    });
    expect(d.markDone).not.toHaveBeenCalled();
  });

  it('skips a deleted Instagram media once and closes the window', async () => {
    const gone = new InstagramApiError(
      'Unsupported get request. Object with ID \'media-9\' does not exist',
      400,
      undefined,
      100,
      33,
    );
    const d = deps({
      listDuePosts: vi.fn(async () => [duePost({ publishOutcomes: [IG_ENTRY] })]),
      fetchCounters: vi.fn(async () => { throw gone; }),
    });
    const report = await collectPostMetrics(d);

    expect(report.recorded).toBe(0);
    expect(report.errors).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('[post-metrics] snapshot skipped', {
      postId: 'post-1',
      provider: 'instagram',
      externalId: 'media-9',
      account_id: 'ig-acct',
      status: 400,
      metaCode: 100,
    });
    expect(d.markDone).toHaveBeenCalledWith('post-1', '3d');
  });

  it('skips permanently unavailable Facebook insights once and closes the window', async () => {
    const unavailable = new FacebookError(
      'FACEBOOK_INSIGHTS_FAILED: (#200) read_insights permission missing',
      400,
      200,
    );
    const d = deps({
      listDuePosts: vi.fn(async () => [duePost({ publishOutcomes: [{ provider: 'facebook', status: 'published', accountId: '111', postId: 'v1' }] })]),
      fetchCounters: vi.fn(async () => { throw unavailable; }),
    });
    const report = await collectPostMetrics(d);

    expect(report.recorded).toBe(0);
    expect(report.errors).toEqual([]);
    expect(logger.info).toHaveBeenCalledWith('[post-metrics] snapshot skipped: insights not available for this post/account', {
      postId: 'post-1',
      provider: 'facebook',
      account_id: '111',
      status: 400,
      metaCode: 200,
    });
    expect(logger.warn).not.toHaveBeenCalled();
    expect(d.markDone).toHaveBeenCalledWith('post-1', '3d');
  });

  it('retries a transient Instagram failure and logs status with meta code', async () => {
    const invalidParam = new InstagramApiError('Invalid parameter', 400, undefined, 100);
    const d = deps({
      listDuePosts: vi.fn(async () => [duePost({ publishOutcomes: [IG_ENTRY] })]),
      fetchCounters: vi.fn(async () => { throw invalidParam; }),
    });
    const report = await collectPostMetrics(d);

    expect(report.recorded).toBe(0);
    expect(report.errors).toEqual(['post-1/instagram: snapshot failed']);
    expect(logger.warn).toHaveBeenCalledWith('[post-metrics] snapshot failed', {
      postId: 'post-1',
      provider: 'instagram',
      account_id: 'ig-acct',
      error: 'Invalid parameter',
      status: 400,
      metaCode: 100,
    });
    expect(d.markDone).not.toHaveBeenCalled();
  });

  it('caps the run at MAX_POSTS_PER_RUN and flags truncation', async () => {
    const posts = Array.from({ length: MAX_POSTS_PER_RUN + 1 }, (_, i) => duePost({ id: `post-${i}` }));
    const d = deps({ listDuePosts: vi.fn(async () => posts.map((post) => ({ ...post, publishOutcomes: [] }))) });
    const report = await collectPostMetrics(d);

    expect(report.checked).toBe(MAX_POSTS_PER_RUN);
    expect(report.truncated).toBe(true);
  });

  it('stops when the time budget is spent and flags truncation', async () => {
    const start = new Date('2026-10-21T12:00:00.000Z').getTime();
    const times = [start, start, start + RUN_TIME_BUDGET_MS + 1];
    const d = deps({
      listDuePosts: vi.fn(async () => [duePost(), duePost({ id: 'post-2' })]),
      now: () => new Date(times.shift() ?? start + RUN_TIME_BUDGET_MS + 1),
    });
    const report = await collectPostMetrics(d);

    expect(report.checked).toBe(1);
    expect(report.truncated).toBe(true);
  });
});

describe('createPostMetricsStore', () => {
  function fakeFrom(tables: Record<string, { data: unknown; error: unknown }>) {
    return vi.fn((table: string) => {
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'gte', 'in', 'order']) {
        builder[method] = vi.fn((..._args: unknown[]) => builder);
      }
      builder.limit = vi.fn(async () => tables[table] ?? { data: [], error: null });
      return builder;
    });
  }

  function scannedPost(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: 'post-1',
      user_id: 'user-1',
      status: 'published',
      published_at: '2026-10-18T12:00:00.000Z',
      publish_outcomes: [YT_ENTRY, IG_ENTRY],
      ...overrides,
    };
  }

  it('reads due posts through find_post_metrics_due and maps collected keys', async () => {
    const rpc = vi.fn(async () => ({
      data: [
        {
          post_id: 'post-1',
          user_id: 'user-1',
          published_at: '2026-10-20T10:00:00.000Z',
          publish_outcomes: [YT_ENTRY],
          metrics_window: '3d',
          collected_keys: ['youtube:abc123'],
        },
        { post_id: 'post-2', user_id: 'user-1', publish_outcomes: 'junk', metrics_window: '28d', collected_keys: [] },
        { post_id: 'bad', user_id: 'user-1', publish_outcomes: [], metrics_window: '30d', collected_keys: [] },
      ],
      error: null,
    }));
    const store = createPostMetricsStore({ rpc, from: fakeFrom({}) } as unknown as SupabaseClient);
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);

    expect(rpc).toHaveBeenCalledWith('find_post_metrics_due', {
      p_now: '2026-10-21T12:00:00.000Z',
      p_limit: 51,
    });
    expect(posts).toEqual([
      { id: 'post-1', userId: 'user-1', publishedAt: '2026-10-20T10:00:00.000Z', publishOutcomes: [YT_ENTRY], window: '3d', collectedKeys: new Set(['youtube:abc123']) },
      { id: 'post-2', userId: 'user-1', publishedAt: null, publishOutcomes: [], window: '28d', collectedKeys: new Set() },
    ]);
  });

  it('throws when the due-posts RPC returns an error', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'boom' } }));
    const store = createPostMetricsStore({ rpc } as unknown as SupabaseClient);
    await expect(store.listDuePosts(new Date(), 51)).rejects.toThrow('due posts lookup failed: boom');
  });

  it('re-opens a done post when a target appears after it was marked done', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: { data: [scannedPost()], error: null },
        post_metrics: {
          data: [{ post_id: 'post-1', provider: 'youtube', external_id: 'abc123', metrics_window: '3d', analytics_status: 'ok' }],
          error: null,
        },
      }),
    } as unknown as SupabaseClient);
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);

    expect(posts).toEqual([{
      id: 'post-1', userId: 'user-1', publishedAt: '2026-10-18T12:00:00.000Z', publishOutcomes: [YT_ENTRY, IG_ENTRY], window: '3d',
      collectedKeys: new Set(['youtube:abc123']),
    }]);
  });

  it('does not count a scope_missing YouTube snapshot as collected', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: { data: [scannedPost()], error: null },
        post_metrics: {
          data: [{ post_id: 'post-1', provider: 'youtube', external_id: 'abc123', metrics_window: '3d', analytics_status: 'scope_missing' }],
          error: null,
        },
      }),
    } as unknown as SupabaseClient);
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);
    expect(posts).toEqual([{
      id: 'post-1', userId: 'user-1', publishedAt: '2026-10-18T12:00:00.000Z', publishOutcomes: [YT_ENTRY, IG_ENTRY], window: '3d',
      collectedKeys: new Set(),
    }]);
  });

  it('does not count a YouTube snapshot with a null Analytics status as collected', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: { data: [scannedPost()], error: null },
        post_metrics: {
          data: [{ post_id: 'post-1', provider: 'youtube', external_id: 'abc123', metrics_window: '3d', analytics_status: null }],
          error: null,
        },
      }),
    } as unknown as SupabaseClient);
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);
    expect(posts).toEqual([{
      id: 'post-1', userId: 'user-1', publishedAt: '2026-10-18T12:00:00.000Z', publishOutcomes: [YT_ENTRY, IG_ENTRY], window: '3d',
      collectedKeys: new Set(),
    }]);
  });

  it('counts a YouTube snapshot with an ok Analytics status as collected', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: { data: [scannedPost()], error: null },
        post_metrics: {
          data: [{ post_id: 'post-1', provider: 'youtube', external_id: 'abc123', metrics_window: '3d', analytics_status: 'ok' }],
          error: null,
        },
      }),
    } as unknown as SupabaseClient);
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);
    expect(posts).toEqual([{
      id: 'post-1', userId: 'user-1', publishedAt: '2026-10-18T12:00:00.000Z', publishOutcomes: [YT_ENTRY, IG_ENTRY], window: '3d',
      collectedKeys: new Set(['youtube:abc123']),
    }]);
  });

  it('counts a non-YouTube row with a null Analytics status as collected', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: { data: [scannedPost()], error: null },
        post_metrics: {
          data: [{ post_id: 'post-1', provider: 'instagram', external_id: 'media-9', metrics_window: '3d', analytics_status: null }],
          error: null,
        },
      }),
    } as unknown as SupabaseClient);
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);
    expect(posts).toEqual([{
      id: 'post-1', userId: 'user-1', publishedAt: '2026-10-18T12:00:00.000Z', publishOutcomes: [YT_ENTRY, IG_ENTRY], window: '3d',
      collectedKeys: new Set(['instagram:media-9']),
    }]);
  });

  it('does not re-open a post whose targets are all collected', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: { data: [scannedPost()], error: null },
        post_metrics: {
          data: [
            { post_id: 'post-1', provider: 'youtube', external_id: 'abc123', metrics_window: '3d', analytics_status: 'ok' },
            { post_id: 'post-1', provider: 'instagram', external_id: 'media-9', metrics_window: '3d', analytics_status: null },
          ],
          error: null,
        },
      }),
    } as unknown as SupabaseClient);
    await expect(store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51)).resolves.toEqual([]);
  });

  it('re-opens for the 7d window when that window is open and the 3d one is closed', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: { data: [scannedPost({ published_at: '2026-10-14T12:00:00.000Z' })], error: null },
        post_metrics: { data: [], error: null },
      }),
    } as unknown as SupabaseClient);
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);
    expect(posts).toEqual([{
      id: 'post-1', userId: 'user-1', publishedAt: '2026-10-14T12:00:00.000Z', publishOutcomes: [YT_ENTRY, IG_ENTRY], window: '7d', collectedKeys: new Set(),
    }]);
  });

  it('does not re-open a post outside every open window', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: { data: [scannedPost({ published_at: '2026-10-19T12:00:00.000Z' })], error: null },
        post_metrics: { data: [], error: null },
      }),
    } as unknown as SupabaseClient);
    await expect(store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51)).resolves.toEqual([]);
  });

  it('never collects the same post and window twice in one run', async () => {
    const rpc = vi.fn(async () => ({
      data: [{ post_id: 'post-1', user_id: 'user-1', metrics_window: '3d', collected_keys: [] }],
      error: null,
    }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: { data: [scannedPost()], error: null },
        post_metrics: { data: [], error: null },
      }),
    } as unknown as SupabaseClient);
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ id: 'post-1', window: '3d' });
  });

  it('keeps the RPC posts when the re-open scan fails', async () => {
    const rpc = vi.fn(async () => ({
      data: [{ post_id: 'post-1', user_id: 'user-1', metrics_window: '3d', collected_keys: [] }],
      error: null,
    }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({ scheduled_posts: { data: null, error: { message: 'boom' } } }),
    } as unknown as SupabaseClient);
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);
    expect(posts).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledWith('[post-metrics] reopen scan failed', { error: 'boom' });
  });

  it('skips the re-open when the rows read hits its cap', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: { data: [scannedPost()], error: null },
        post_metrics: {
          data: Array.from({ length: REOPEN_ROWS_LIMIT }, (_, index) => ({
            post_id: `post-${index}`, provider: 'youtube', external_id: `v${index}`, metrics_window: '3d', analytics_status: 'ok',
          })),
          error: null,
        },
      }),
    } as unknown as SupabaseClient);
    await expect(store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51)).resolves.toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      '[post-metrics] reopen rows read hit its cap; skipping the re-open this run',
    );
  });

  it('caps the re-opened posts at the remaining run budget', async () => {
    const rpc = vi.fn(async () => ({
      data: Array.from({ length: 49 }, (_, index) => ({
        post_id: `post-${index}`, user_id: 'user-1', metrics_window: '3d', collected_keys: [],
      })),
      error: null,
    }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: {
          data: [
            scannedPost({ id: 'post-99' }),
            scannedPost({ id: 'post-98' }),
          ],
          error: null,
        },
        post_metrics: { data: [], error: null },
      }),
    } as unknown as SupabaseClient);
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);
    expect(posts).toHaveLength(50);
    expect(posts[49]).toMatchObject({ id: 'post-99', window: '3d' });
  });

  it('skips the re-open scan when the RPC already filled the run budget', async () => {
    const rpc = vi.fn(async () => ({
      data: Array.from({ length: 51 }, (_, index) => ({
        post_id: `post-${index}`, user_id: 'user-1', metrics_window: '3d', collected_keys: [],
      })),
      error: null,
    }));
    const from = fakeFrom({ scheduled_posts: { data: [scannedPost()], error: null } });
    const store = createPostMetricsStore({ rpc, from } as unknown as SupabaseClient);
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);
    expect(posts).toHaveLength(51);
    expect(from).not.toHaveBeenCalled();

    const rpc50 = vi.fn(async () => ({
      data: Array.from({ length: 50 }, (_, index) => ({
        post_id: `post-${index}`, user_id: 'user-1', metrics_window: '3d', collected_keys: [],
      })),
      error: null,
    }));
    const from50 = fakeFrom({ scheduled_posts: { data: [scannedPost()], error: null } });
    const store50 = createPostMetricsStore({ rpc: rpc50, from: from50 } as unknown as SupabaseClient);
    const posts50 = await store50.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);
    expect(posts50).toHaveLength(50);
    expect(from50).not.toHaveBeenCalled();
  });

  it('keeps the RPC posts when the re-open rows lookup fails', async () => {
    const rpc = vi.fn(async () => ({
      data: [{ post_id: 'post-1', user_id: 'user-1', metrics_window: '3d', collected_keys: [] }],
      error: null,
    }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: { data: [scannedPost()], error: null },
        post_metrics: { data: null, error: { message: 'boom' } },
      }),
    } as unknown as SupabaseClient);
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);
    expect(posts).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledWith('[post-metrics] reopen rows lookup failed', { error: 'boom' });
  });

  it('treats non-array re-open reads as empty', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const noPosts = createPostMetricsStore({
      rpc,
      from: fakeFrom({ scheduled_posts: { data: 'junk', error: null } }),
    } as unknown as SupabaseClient);
    await expect(noPosts.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51)).resolves.toEqual([]);

    const noRows = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: { data: [scannedPost()], error: null },
        post_metrics: { data: 'junk', error: null },
      }),
    } as unknown as SupabaseClient);
    const posts = await noRows.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);
    expect(posts).toEqual([{
      id: 'post-1', userId: 'user-1', publishedAt: '2026-10-18T12:00:00.000Z', publishOutcomes: [YT_ENTRY, IG_ENTRY], window: '3d',
      collectedKeys: new Set(),
    }]);
  });

  it('skips malformed scanned posts and rows instead of failing the re-open', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: {
          data: [
            scannedPost({ id: 123 }),
            scannedPost({ id: 'post-bad-date', published_at: 'not-a-date' }),
            scannedPost({ id: 'post-no-outcomes', publish_outcomes: 'junk' }),
            scannedPost({ id: 'post-no-targets', publish_outcomes: [{ provider: 'instagram', accountId: 'ig1', status: 'failed' }] }),
            scannedPost(),
          ],
          error: null,
        },
        post_metrics: {
          data: [
            { post_id: 'post-1', provider: 'youtube', external_id: 'abc123', metrics_window: '3d', analytics_status: 'ok' },
            { post_id: 'post-1', provider: 'youtube', external_id: null, metrics_window: '3d' },
            { post_id: 'post-1', provider: 'youtube', external_id: 'abc123', metrics_window: '30d' },
          ],
          error: null,
        },
      }),
    } as unknown as SupabaseClient);
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);
    expect(posts).toEqual([{
      id: 'post-1', userId: 'user-1', publishedAt: '2026-10-18T12:00:00.000Z', publishOutcomes: [YT_ENTRY, IG_ENTRY], window: '3d',
      collectedKeys: new Set(['youtube:abc123']),
    }]);
  });

  it('warns about unknown providers in re-opened publish outcomes and still re-opens the known targets', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const store = createPostMetricsStore({
      rpc,
      from: fakeFrom({
        scheduled_posts: {
          data: [
            scannedPost({ publish_outcomes: [IG_ENTRY, { provider: 'tiktok', status: 'published', accountId: 'tt1', postId: 'v9' }] }),
            scannedPost({ id: 'post-2', publish_outcomes: [{ provider: 'tiktok', status: 'published', accountId: 'tt1', postId: 'v9' }] }),
          ],
          error: null,
        },
        post_metrics: { data: [], error: null },
      }),
    } as unknown as SupabaseClient);
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 51);
    expect(posts).toEqual([{
      id: 'post-1', userId: 'user-1', publishedAt: '2026-10-18T12:00:00.000Z', publishOutcomes: [IG_ENTRY, { provider: 'tiktok', status: 'published', accountId: 'tt1', postId: 'v9' }], window: '3d',
      collectedKeys: new Set(),
    }]);
    expect(logger.warn).toHaveBeenCalledWith('[post-metrics] unknown provider in re-opened publish outcomes', { postId: 'post-1', provider: 'tiktok' });
    expect(logger.warn).toHaveBeenCalledWith('[post-metrics] unknown provider in re-opened publish outcomes', { postId: 'post-2', provider: 'tiktok' });
  });

  it('upserts one row per post/video/window, returns its prompt version and throws on a write error', async () => {
    const single = vi.fn(async () => ({ data: { prompt_version_id: 'version-3' }, error: null }));
    const select = vi.fn(() => ({ single }));
    const upsert = vi.fn(() => ({ select }));
    const from = vi.fn(() => ({ upsert }));
    const store = createPostMetricsStore({ from } as unknown as SupabaseClient);
    const tag = await store.saveMetrics({
      postId: 'post-1',
      userId: 'user-1',
      provider: 'youtube',
      accountId: 'yt-acct',
      externalId: 'abc123',
      window: '7d',
      ageSeconds: 604_900,
      ...COUNTERS,
    });

    expect(from).toHaveBeenCalledWith('post_metrics');
    expect(upsert).toHaveBeenCalledWith(
      {
        post_id: 'post-1',
        user_id: 'user-1',
        provider: 'youtube',
        account_id: 'yt-acct',
        external_id: 'abc123',
        metrics_window: '7d',
        views: 1200,
        likes: 80,
        comments: 9,
        saves: null,
        analytics_status: null,
        analytics_views: null,
        engaged_views: null,
        average_view_duration_seconds: null,
        average_view_percentage: null,
        content_type: null,
        analytics_start_date: null,
        analytics_end_date: null,
        age_seconds: 604_900,
      },
      { onConflict: 'post_id,provider,external_id,metrics_window' },
    );
    expect(select).toHaveBeenCalledWith('prompt_version_id, prompt_ref');
    expect(tag).toEqual({ promptVersionId: 'version-3', promptRef: null });

    single.mockResolvedValueOnce({ data: null, error: { message: 'denied' } } as never);
    await expect(
      store.saveMetrics({
        postId: 'post-1', userId: 'user-1', provider: 'youtube', accountId: 'a', externalId: 'b', window: '7d', ageSeconds: null, ...COUNTERS,
      }),
    ).rejects.toThrow('metrics write failed: denied');
  });

  it('marks a post done in post_metrics_done and throws on a write error', async () => {
    const upsert = vi.fn(async () => ({ error: null }));
    const from = vi.fn(() => ({ upsert }));
    const store = createPostMetricsStore({ from } as unknown as SupabaseClient);
    await store.markDone('post-1', '7d');

    expect(from).toHaveBeenCalledWith('post_metrics_done');
    expect(upsert).toHaveBeenCalledWith(
      { post_id: 'post-1', metrics_window: '7d' },
      { onConflict: 'post_id,metrics_window' },
    );

    upsert.mockResolvedValueOnce({ error: { message: 'denied' } } as never);
    await expect(store.markDone('post-1', '7d')).rejects.toThrow('mark done failed: denied');
  });

  it('find_post_metrics_due skips posts already in post_metrics_done (SQL sync)', () => {
    const sql = readFileSync(join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '025_post-metrics.sql'), 'utf8');
    expect(sql.includes('create table if not exists public.post_metrics_done')).toBe(true);
    const fn = sql.slice(sql.indexOf('create or replace function public.find_post_metrics_due'));
    const due = fn.slice(0, fn.indexOf('select\n    d.id'));
    expect(due.includes('not exists')).toBe(true);
    expect(due.includes('from public.post_metrics_done pmd')).toBe(true);
  });

  it('writes only columns that exist on public.post_metrics (schema sync)', () => {
    const sql = readFileSync(
      join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '025_post-metrics.sql'),
      'utf8',
    );
    const table = sql.match(/create table if not exists public\.post_metrics \(([\s\S]*?)\n\);/i);
    expect(table).not.toBeNull();
    const columns = new Set((table?.[1] ?? '').split('\n').map((line) => line.trim().split(/\s+/)[0]));
    for (const key of [
      'post_id', 'user_id', 'provider', 'account_id', 'external_id', 'metrics_window', 'views', 'likes', 'comments', 'saves',
    ]) {
      expect(columns.has(key)).toBe(true);
    }
    const sql026 = readFileSync(
      join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '026_post-metrics-dimensions.sql'),
      'utf8',
    );
    expect(sql026).toContain('add column if not exists persona_id');
    expect(sql).toContain('unique (post_id, provider, external_id, metrics_window)');
  });
});

describe('migration 026 (post metrics dimensions)', () => {
  const sql = readFileSync(join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '026_post-metrics-dimensions.sql'), 'utf8');

  it('adds the persona_id column the web reads, while 086 drops the generation-only script_angle', () => {
    expect(sql.includes('add column if not exists persona_id uuid')).toBe(true);
    const sql086 = readFileSync(join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '087_remove-generation-and-tokens.sql'), 'utf8');
    expect(sql086).toContain('alter table public.post_metrics drop column if exists script_angle;');
  });

  it('fills persona_id on insert from the post schedule', () => {
    expect(sql.includes('before insert on public.post_metrics')).toBe(true);
    expect(sql.includes('join public.schedules s on s.id = sp.schedule_id')).toBe(true);
  });

  it('backfills persona_id for snapshots written before the trigger existed', () => {
    expect(sql.includes('update public.post_metrics pm')).toBe(true);
    expect(sql.includes('set persona_id = s.persona_id')).toBe(true);
    expect(sql.includes('where pm.post_id = sp.id and pm.persona_id is null')).toBe(true);
  });
});

describe('migration 039 (post metrics retention + 28d window)', () => {
  const sql = readFileSync(join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '039_post-metrics-retention.sql'), 'utf8');

  it('adds every retention column saveMetrics writes', async () => {
    const single = vi.fn(async () => ({ data: { prompt_version_id: null }, error: null }));
    const upsert = vi.fn((_row: unknown, _options: unknown) => ({ select: () => ({ single }) }));
    const store = createPostMetricsStore({ from: vi.fn(() => ({ upsert })) } as unknown as SupabaseClient);
    await store.saveMetrics({
      postId: 'p', userId: 'u', provider: 'youtube', accountId: 'a', externalId: 'v', window: '28d', ageSeconds: null,
      ...COUNTERS,
      retention: {
        status: 'ok', analyticsViews: 1000, engagedViews: 640, averageViewDurationSeconds: 21.4,
        averageViewPercentage: 78.2, contentType: 'SHORTS', startDate: '2026-10-01', endDate: '2026-10-26',
      },
    });
    const written: unknown = upsert.mock.calls[0]?.[0];
    expect(written).toMatchObject({
      metrics_window: '28d',
      analytics_status: 'ok',
      analytics_views: 1000,
      engaged_views: 640,
      average_view_duration_seconds: 21.4,
      average_view_percentage: 78.2,
      content_type: 'SHORTS',
      analytics_start_date: '2026-10-01',
      analytics_end_date: '2026-10-26',
    });
    const retentionKeys = Object.keys(typeof written === 'object' && written !== null ? written : {})
      .filter((key) => key.startsWith('analytics_') || ['engaged_views', 'average_view_duration_seconds', 'average_view_percentage', 'content_type'].includes(key));
    expect(retentionKeys).toHaveLength(8);
    for (const key of retentionKeys) {
      expect(sql.includes(`add column if not exists ${key} `)).toBe(true);
    }
  });

  it('pins the analytics_status values to the AnalyticsStatus union', () => {
    const quoted = ANALYTICS_STATUSES.map((status) => `'${status}'`).join(', ');
    expect(sql).toContain(`check (analytics_status in (${quoted}))`);
  });

  it('opens the 28d window on both window checks and in find_post_metrics_due', () => {
    expect(sql).toContain("alter table public.post_metrics\n  add constraint post_metrics_metrics_window_check\n  check (metrics_window in ('24h', '7d', '28d'))");
    expect(sql).toContain("alter table public.post_metrics_done\n  add constraint post_metrics_done_metrics_window_check\n  check (metrics_window in ('24h', '7d', '28d'))");
    const fn = sql.slice(sql.indexOf('create or replace function public.find_post_metrics_due'));
    expect(fn).toContain("values ('24h', 24), ('7d', 168), ('28d', 672)");
    expect(fn).toContain('from public.post_metrics_done pmd');
    expect(fn).toContain("and (pm.analytics_status is null or pm.analytics_status = 'scope_missing')");
    expect(fn).toContain('grant execute on function public.find_post_metrics_due(timestamptz, integer) to service_role');
  });

  it('defines the reconnect reset for snapshots without an Analytics scope', () => {
    const fn = sql.slice(sql.indexOf('create or replace function public.reset_post_metrics_windows'));
    expect(fn).toContain('delete from public.post_metrics_done pmd');
    expect(fn).toContain('and pmd.metrics_window = pm.metrics_window');
    expect(fn).toContain("and pm.provider = 'youtube'");
    expect(fn).toContain('and pm.account_id = p_account_id');
    expect(fn).toContain("and (pm.analytics_status is null or pm.analytics_status = 'scope_missing')");
    expect(fn).toContain('update public.post_metrics pm');
    expect(fn).toContain("set analytics_status = 'no_data'");
    expect(fn).toContain("and pm.analytics_status = 'scope_missing'");
    expect(fn).toContain('and not exists (');
    expect(fn).toContain("join (values ('24h', 24), ('7d', 168), ('28d', 672)) w(metrics_window, start_hours)");
    expect(sql).toContain('grant execute on function public.reset_post_metrics_windows(uuid, text) to service_role');
  });
});
