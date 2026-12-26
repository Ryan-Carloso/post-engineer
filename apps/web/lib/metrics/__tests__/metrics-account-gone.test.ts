import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { collectPostMetrics, type MetricsTarget, type PostMetricsDeps } from '../post-metrics';
import { logger } from '@/lib/logger';
import { AccountNotFoundError } from '@/lib/errors';

const COUNTERS = { views: 1200, likes: 80, comments: 9, saves: null };
const NOW = new Date('2026-11-21T12:00:00.000Z');

const YT_ENTRY = {
  provider: 'youtube',
  status: 'published',
  accountId: 'yt-acct',
  videoUrl: 'https://www.youtube.com/watch?v=abc123',
};
const IG_ENTRY = { provider: 'instagram', status: 'published', accountId: 'ig-acct', postId: 'media-9' };

const INSTAGRAM_GONE = new AccountNotFoundError('Social account not found for instagram/ig-acct');

function failInstagramWith(error: unknown) {
  return vi.fn(async (_userId: string, target: MetricsTarget) => {
    if (target.provider === 'instagram') throw error;
    return COUNTERS;
  });
}

function windowedDeps(overrides: Partial<PostMetricsDeps> = {}): PostMetricsDeps {
  return {
    listDuePosts: vi.fn(async () => [
      {
        id: 'post-1',
        userId: 'user-1',
        publishedAt: '2026-11-18T12:00:00.000Z',
        publishOutcomes: [YT_ENTRY, IG_ENTRY],
        window: '3d' as const,
        collectedKeys: new Set<string>(),
      },
    ]),
    fetchCounters: vi.fn(async () => COUNTERS),
    resolveTarget: vi.fn(async (_userId: string, target: MetricsTarget) => target),
    saveMetrics: vi.fn(async () => ({ promptVersionId: null })),
    markDone: vi.fn(async () => undefined),
    track: vi.fn(),
    now: () => NOW,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('collectPostMetrics with a deleted account', () => {
  it('skips the snapshot without a warning or report error and still marks the window done', async () => {
    const d = windowedDeps({ fetchCounters: failInstagramWith(INSTAGRAM_GONE) });

    const report = await collectPostMetrics(d);

    expect(report).toEqual({ checked: 1, recorded: 1, errors: [], truncated: false });
    expect(d.markDone).toHaveBeenCalledWith('post-1', '3d');
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith('[post-metrics] snapshot skipped: account gone', {
      postId: 'post-1',
      provider: 'instagram',
      account_id: 'ig-acct',
    });
  });

  it('keeps a transient failure retried: the window is not marked done', async () => {
    const d = windowedDeps({ fetchCounters: failInstagramWith(Object.assign(new Error('x'), { status: 500 })) });

    const report = await collectPostMetrics(d);

    expect(report.errors).toEqual(['post-1/instagram: snapshot failed']);
    expect(d.markDone).not.toHaveBeenCalled();
  });
});
