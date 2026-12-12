import { describe, expect, it } from 'vitest';
import { narrowDailyMetrics, narrowLiveCounts, narrowPostMetrics, narrowPostScript } from '../slot-detail';

describe('narrowPostScript', () => {
  it('returns the script facts for a well-formed payload', () => {
    expect(
      narrowPostScript({ id: 'script-1', title: 'Hook test', hook: 'Did you know?', status: 'approved' }),
    ).toEqual({ id: 'script-1', title: 'Hook test', hook: 'Did you know?', status: 'approved' });
  });

  it('returns null for a non-object payload', () => {
    expect(narrowPostScript(null)).toBeNull();
    expect(narrowPostScript(undefined)).toBeNull();
    expect(narrowPostScript('script')).toBeNull();
    expect(narrowPostScript(42)).toBeNull();
  });

  it('returns null when a field is missing or mistyped', () => {
    expect(narrowPostScript({ title: 'Hook test', hook: 'Did you know?', status: 'approved' })).toBeNull();
    expect(narrowPostScript({ id: 7, title: 'Hook test', hook: 'Did you know?', status: 'approved' })).toBeNull();
    expect(narrowPostScript({ id: 'script-1', title: 'Hook test', hook: 3, status: 'approved' })).toBeNull();
    expect(narrowPostScript({ id: 'script-1', title: 'Hook test', hook: 'Did you know?' })).toBeNull();
  });
});

describe('narrowPostMetrics', () => {
  const validEntry = {
    postId: 'post-1',
    personaId: 'persona-1',
    provider: 'youtube',
    accountId: 'account-1',
    externalId: 'video-1',
    publishedAt: '2026-11-01T10:00:00Z',
    views: 100,
    likes: 10,
    comments: 2,
    saves: 1,
    analyticsViews: 90,
    engagedViews: 50,
    stayedToWatchPct: 42.5,
    averageViewDurationSeconds: 30,
    averageViewPercentage: 75,
    contentType: 'video',
    analyticsStatus: 'ok',
    provisional: true,
    collected: true,
    collectedAt: '2026-11-02T10:00:00Z',
    ageHours: 24.5,
  };

  it('returns an empty list for a non-array payload', () => {
    expect(narrowPostMetrics(null)).toEqual([]);
    expect(narrowPostMetrics(undefined)).toEqual([]);
    expect(narrowPostMetrics('metrics')).toEqual([]);
    expect(narrowPostMetrics({ window: '3d', entries: [] })).toEqual([]);
  });

  it('narrows a full entry and keeps every measured field', () => {
    expect(narrowPostMetrics([{ window: '3d', entries: [validEntry] }])).toEqual([
      { window: '3d', entries: [validEntry] },
    ]);
  });

  it('keeps a window whose entries are all dropped', () => {
    expect(narrowPostMetrics([{ window: '7d', entries: ['nope'] }])).toEqual([{ window: '7d', entries: [] }]);
    expect(narrowPostMetrics([{ window: '28d', entries: [] }])).toEqual([{ window: '28d', entries: [] }]);
  });

  it('skips windows with an unknown window or non-array entries', () => {
    expect(narrowPostMetrics([{ window: '30d', entries: [validEntry] }])).toEqual([]);
    expect(narrowPostMetrics([{ window: '3d', entries: 'none' }])).toEqual([]);
    expect(narrowPostMetrics(['window', 42, null])).toEqual([]);
  });

  it('skips entries with an unknown provider or missing required strings', () => {
    const badProvider = { ...validEntry, provider: 'tiktok' };
    const missingPostId = { ...validEntry };
    delete (missingPostId as Record<string, unknown>).postId;
    const missingAccountId = { ...validEntry, accountId: 9 };
    const missingExternalId = { ...validEntry, externalId: null };
    const missingPublishedAt = { ...validEntry };
    delete (missingPublishedAt as Record<string, unknown>).publishedAt;
    const missingCollectedAt = { ...validEntry, collectedAt: undefined };
    expect(
      narrowPostMetrics([
        {
          window: '3d',
          entries: [badProvider, missingPostId, missingAccountId, missingExternalId, missingPublishedAt, missingCollectedAt],
        },
      ]),
    ).toEqual([{ window: '3d', entries: [] }]);
  });

  it('nulls non-finite or non-number measurements', () => {
    expect(
      narrowPostMetrics([
        {
          window: '3d',
          entries: [{ ...validEntry, views: '100', likes: Number.NaN, comments: Number.POSITIVE_INFINITY, saves: undefined }],
        },
      ]),
    ).toEqual([
      {
        window: '3d',
        entries: [{ ...validEntry, views: null, likes: null, comments: null, saves: null }],
      },
    ]);
  });

  it('nulls an unknown analytics status and a non-string content type', () => {
    expect(
      narrowPostMetrics([
        {
          window: '3d',
          entries: [{ ...validEntry, analyticsStatus: 'weird', contentType: 5, personaId: 9 }],
        },
      ]),
    ).toEqual([
      {
        window: '3d',
        entries: [{ ...validEntry, analyticsStatus: null, contentType: null, personaId: null }],
      },
    ]);
  });

  it('treats provisional and collected as false unless exactly true', () => {
    expect(
      narrowPostMetrics([
        { window: '3d', entries: [{ ...validEntry, provisional: 1, collected: 'yes' }] },
      ]),
    ).toEqual([
      {
        window: '3d',
        entries: [{ ...validEntry, provisional: false, collected: false }],
      },
    ]);
  });
});

describe('narrowDailyMetrics', () => {
  it('keeps well-formed daily rows and drops the rest', () => {
    expect(narrowDailyMetrics([
      { provider: 'youtube', externalId: 'vid-1', views: 321, likes: 9, comments: 2, saves: null, collectedAt: '2026-12-08T20:00:00.000Z' },
      { provider: 'tiktok', externalId: 'x', views: 1, likes: 0, comments: 0, saves: 0, collectedAt: '2026-12-08T20:00:00.000Z' },
      'nope',
    ])).toEqual([
      { provider: 'youtube', externalId: 'vid-1', views: 321, likes: 9, comments: 2, saves: null, collectedAt: '2026-12-08T20:00:00.000Z', snapshotDate: '2026-12-08' },
    ]);
    expect(narrowDailyMetrics(undefined)).toEqual([]);
  });
});

describe('narrowLiveCounts', () => {
  const live = {
    postId: 'post-1', personaId: null, provider: 'youtube', accountId: 'a', externalId: 'v',
    publishedAt: '2026-11-01T10:00:00Z', views: 10, likes: null, comments: 1, saves: null,
    fetchedAt: '2026-11-02T10:00:00Z', viewsPerDay: 10,
  };

  it('keeps well-formed live counts and drops the rest', () => {
    expect(narrowLiveCounts([live, { ...live, provider: 'tiktok' }, null, { ...live, views: 'x' }])).toEqual([live]);
    expect(narrowLiveCounts(undefined)).toEqual([]);
  });
});
