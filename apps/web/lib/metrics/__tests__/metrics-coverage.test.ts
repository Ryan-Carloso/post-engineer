import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { findRepoRoot } from '@/test/repo-root';

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import {
  METRICS_NONE, METRICS_ROW_LIMIT, METRICS_WINDOWS, METRICS_WINDOW_START_HOURS, METRICS_WINDOW_WIDTH_HOURS, metricsWindowRange,
  type MetricsQuery, type MetricsRowView,
} from '../metrics-query';
import { computeCoverage, fetchCoverage, type CoveragePostInput } from '../metrics-coverage';
import { logger } from '@/lib/logger';

beforeEach(() => {
  vi.clearAllMocks();
});

const NOW = new Date('2026-10-22T12:00:00.000Z');
const PERSONA = '11111111-2222-4333-8444-555555555555';

const YT_OUTCOME = { provider: 'youtube', accountId: 'yt', status: 'published', videoUrl: 'https://www.youtube.com/shorts/abc123' };
const IG_OUTCOME = { provider: 'instagram', accountId: 'ig1', status: 'published', postId: 'ig-media-1' };
const IG_FAILED_OUTCOME = { provider: 'instagram', accountId: 'ig1', status: 'failed', error: 'timeout' };
const THREADS_OUTCOME = { provider: 'threads', accountId: 'th1', status: 'published', postId: 'th-post-1' };

function post(overrides: Partial<CoveragePostInput> = {}): CoveragePostInput {
  return {
    id: 'post-1',
    personaId: PERSONA,
    publishedAt: '2026-10-19T12:00:00.000Z',
    outcomes: [YT_OUTCOME],
    ...overrides,
  };
}

const PUBLISHED_AT = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();

function row(overrides: Partial<MetricsRowView> = {}): MetricsRowView {
  return {
    postId: 'post-1', personaId: PERSONA, provider: 'youtube', accountId: 'yt', externalId: 'abc123',
    publishedAt: PUBLISHED_AT, views: 100, likes: null, comments: null, saves: null, collectedAt: '2026-10-19T12:00:00.000Z',
    analyticsViews: null, engagedViews: null, stayedToWatchPct: null, averageViewDurationSeconds: null,
    averageViewPercentage: null, contentType: null, analyticsStatus: null, provisional: false, ageHours: null,
    ...overrides,
  };
}

function query(overrides: Partial<MetricsQuery> = {}): MetricsQuery {
  return { window: '3d', personaId: null, accountId: null, provider: null, postId: null, ...overrides };
}

function compute(
  input: Partial<Parameters<typeof computeCoverage>[0]> = {},
): ReturnType<typeof computeCoverage> {
  return computeCoverage({
    posts: [post()],
    rows: [],
    donePostIds: new Set(),
    query: query(),
    now: NOW,
    ...input,
  });
}

describe('computeCoverage post filter', () => {
  it('counts only the named post, so its coverage survives the row cap', () => {
    const result = compute({
      posts: [post({ id: 'post-1' }), post({ id: 'post-2' })],
      query: query({ postId: 'post-2' }),
    });
    expect(result.items.map((item) => item.postId)).toEqual(['post-2']);
    expect(result.networks).toEqual([
      { provider: 'youtube', collected: 0, waiting: 1, missed: 0, noTarget: 0, publishFailed: 0 },
    ]);
  });
});

describe('metricsWindowRange', () => {
  it('opens start_hours after publish and closes 72h later (migration 119 bounds)', () => {
    const range = metricsWindowRange('3d', new Date('2026-10-19T12:00:00.000Z'));
    expect(range.opensAt.toISOString()).toBe('2026-10-22T12:00:00.000Z');
    expect(range.closesAt.toISOString()).toBe('2026-10-25T12:00:00.000Z');
    const week = metricsWindowRange('7d', new Date('2026-10-14T12:00:00.000Z'));
    expect(week.opensAt.toISOString()).toBe('2026-10-21T12:00:00.000Z');
    expect(week.closesAt.toISOString()).toBe('2026-10-24T12:00:00.000Z');
    const month = metricsWindowRange('28d', new Date('2026-09-24T12:00:00.000Z'));
    expect(month.opensAt.toISOString()).toBe('2026-10-22T12:00:00.000Z');
    expect(month.closesAt.toISOString()).toBe('2026-10-25T12:00:00.000Z');
  });
});

describe('metrics window hours (migration 119)', () => {
  it('matches the due SQL values the collector and coverage share', () => {
    const sql = readFileSync(
      join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '119_metrics-live-and-alarm.sql'),
      'utf8',
    );
    const fn = sql.slice(sql.indexOf('create or replace function public.find_post_metrics_due'));
    const values = METRICS_WINDOWS
      .map((window) => `('${window}', ${METRICS_WINDOW_START_HOURS[window]})`)
      .join(', ');
    expect(fn).toContain(`values ${values}`);
    expect(fn).toContain(`make_interval(hours => w.start_hours + ${METRICS_WINDOW_WIDTH_HOURS})`);
    expect(METRICS_WINDOW_WIDTH_HOURS).toBe(72);
  });
});

describe('computeCoverage', () => {

  it('lists a missing target as retrying while its window is open', () => {
    const { items, truncated, unknownProviders } = compute();
    expect(truncated).toBe(false);
    expect(unknownProviders).toEqual([]);
    expect(items).toEqual([{
      postId: 'post-1',
      personaId: PERSONA,
      provider: 'youtube',
      accountId: 'yt',
      externalId: 'abc123',
      reason: 'retrying',
      publishedAt: '2026-10-19T12:00:00.000Z',
      windowOpensAt: '2026-10-22T12:00:00.000Z',
      windowClosesAt: '2026-10-25T12:00:00.000Z',
    }]);
  });

  it('lists a target as pending while its window has not opened yet', () => {
    const { items } = compute({ posts: [post({ publishedAt: '2026-10-19T13:00:00.000Z' })] });
    expect(items).toHaveLength(1);
    expect(items[0]?.reason).toBe('pending');
    expect(items[0]?.windowOpensAt).toBe('2026-10-22T13:00:00.000Z');
  });

  it('lists a closed-window missing target as missed when the post is not done', () => {
    const { items } = compute({ posts: [post({ publishedAt: '2026-10-16T12:00:00.000Z' })] });
    expect(items).toHaveLength(1);
    expect(items[0]?.reason).toBe('missed');
  });

  it('lists a closed-window missing target as no-target when the post is done', () => {
    const { items } = compute({
      posts: [post({ publishedAt: '2026-10-16T12:00:00.000Z' })],
      donePostIds: new Set(['post-1']),
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.reason).toBe('no-target');
  });

  it('lists a failed publish outcome as publish-failed with a null external id', () => {
    const { items } = compute({ posts: [post({ outcomes: [IG_FAILED_OUTCOME] })] });
    expect(items).toEqual([expect.objectContaining({
      provider: 'instagram',
      accountId: 'ig1',
      externalId: null,
      reason: 'publish-failed',
    })]);
  });

  it('keeps one publish-failed item per (provider, account) when several videos fail there', () => {
    const { items } = compute({
      posts: [post({ outcomes: [IG_FAILED_OUTCOME, IG_FAILED_OUTCOME, { provider: 'youtube', accountId: 'yt', status: 'failed' }] })],
    });
    expect(items).toHaveLength(2);
    expect(items.filter((item) => item.provider === 'instagram')).toHaveLength(1);
    const { items: twoPosts } = compute({
      posts: [
        post({ id: 'post-1', outcomes: [IG_FAILED_OUTCOME] }),
        post({ id: 'post-2', outcomes: [IG_FAILED_OUTCOME] }),
      ],
    });
    expect(twoPosts).toHaveLength(2);
  });

  it('keeps only its own personas for a scoped caller and hides persona-less posts', () => {
    const posts = [
      post({ id: 'post-own', personaId: PERSONA }),
      post({ id: 'post-other', personaId: 'other-persona' }),
      post({ id: 'post-orphan', personaId: null }),
    ];
    const { items } = compute({ posts, personaIds: [PERSONA] });
    expect(items.map((item) => item.postId)).toEqual(['post-own']);
  });

  it('shows nothing when the scope is empty', () => {
    const posts = [
      post({ id: 'post-own', personaId: PERSONA }),
      post({ id: 'post-orphan', personaId: null }),
    ];
    const { items } = compute({ posts, personaIds: [] });
    expect(items).toEqual([]);
  });

  it('keeps a persona-less post for an unrestricted caller', () => {
    const posts = [post({ id: 'post-orphan', personaId: null })];
    expect(compute({ posts }).items.map((item) => item.postId)).toEqual(['post-orphan']);
  });

  it('is unrestricted without a scope', () => {
    const posts = [
      post({ id: 'post-own', personaId: PERSONA }),
      post({ id: 'post-other', personaId: 'other-persona' }),
    ];
    expect(compute({ posts }).items).toHaveLength(2);
  });

  it('skips posts with an unparseable publish date', () => {
    const { items } = compute({ posts: [post({ publishedAt: 'not-a-date' })] });
    expect(items).toEqual([]);
  });

  it('shows persona-less posts under the none persona filter, hides persona posts', () => {
    const posts = [
      post({ id: 'post-own', personaId: PERSONA }),
      post({ id: 'post-none', personaId: null }),
    ];
    const { items } = compute({ posts, query: query({ personaId: METRICS_NONE }) });
    expect(items.map((item) => item.postId)).toEqual(['post-none']);
  });

  it('skips non-object entries and failed entries with unknown providers or no account', () => {
    const { items } = compute({
      posts: [post({ outcomes: [
        'junk',
        null,
        { provider: 'tiktok', accountId: 'a', status: 'failed' },
        { provider: 'instagram', status: 'failed' },
        { provider: 'instagram', accountId: '', status: 'failed' },
        IG_FAILED_OUTCOME,
      ] })],
    });
    expect(items).toEqual([expect.objectContaining({
      provider: 'instagram', accountId: 'ig1', externalId: null, reason: 'publish-failed',
    })]);
  });

  it('does not list failed publishes filtered out by provider or account', () => {
    const failed = post({ outcomes: [IG_FAILED_OUTCOME] });
    expect(compute({ posts: [failed], query: query({ provider: 'youtube' }) }).items).toEqual([]);
    expect(compute({ posts: [failed], query: query({ accountId: 'other' }) }).items).toEqual([]);
  });

  it('skips targets that already have a snapshot row', () => {
    const { items, networks } = compute({ rows: [row()] });
    expect(items).toEqual([]);
    expect(networks).toEqual([{
      provider: 'youtube', collected: 1, waiting: 0, missed: 0, noTarget: 0, publishFailed: 0,
    }]);
  });

  it('counts collected, waiting, missed, no-target and publish-failed per network', () => {
    const posts = [
      post({ id: 'collected', outcomes: [YT_OUTCOME] }),
      post({ id: 'pending', publishedAt: '2026-10-19T13:00:00.000Z', outcomes: [YT_OUTCOME] }),
      post({ id: 'retrying', outcomes: [IG_OUTCOME] }),
      post({ id: 'missed', publishedAt: '2026-10-16T12:00:00.000Z', outcomes: [IG_OUTCOME] }),
      post({ id: 'done', publishedAt: '2026-10-16T12:00:00.000Z', outcomes: [THREADS_OUTCOME] }),
      post({ id: 'failed', outcomes: [IG_FAILED_OUTCOME] }),
    ];
    const { items, networks } = compute({
      posts,
      rows: [{ postId: 'collected', provider: 'youtube', externalId: 'abc123' }],
      donePostIds: new Set(['done']),
    });
    expect(items.map((item) => item.postId)).not.toContain('collected');
    expect(networks).toEqual([
      { provider: 'youtube', collected: 1, waiting: 1, missed: 0, noTarget: 0, publishFailed: 0 },
      { provider: 'instagram', collected: 0, waiting: 1, missed: 1, noTarget: 0, publishFailed: 1 },
      { provider: 'threads', collected: 0, waiting: 0, missed: 0, noTarget: 1, publishFailed: 0 },
    ]);
  });

  it('applies persona, provider and account filters to the network totals', () => {
    const posts = [
      post({ id: 'own', outcomes: [YT_OUTCOME, IG_OUTCOME] }),
      post({ id: 'other', personaId: 'other-persona', outcomes: [THREADS_OUTCOME] }),
    ];
    const rows = [{ postId: 'own', provider: 'youtube' as const, externalId: 'abc123' }];
    expect(compute({ posts, rows, query: query({ provider: 'instagram' }) }).networks).toEqual([
      { provider: 'instagram', collected: 0, waiting: 1, missed: 0, noTarget: 0, publishFailed: 0 },
    ]);
    expect(compute({ posts, rows, query: query({ accountId: 'ig1' }) }).networks).toEqual([
      { provider: 'instagram', collected: 0, waiting: 1, missed: 0, noTarget: 0, publishFailed: 0 },
    ]);
    expect(compute({ posts, rows, personaIds: [PERSONA] }).networks).toEqual([
      { provider: 'youtube', collected: 1, waiting: 0, missed: 0, noTarget: 0, publishFailed: 0 },
      { provider: 'instagram', collected: 0, waiting: 1, missed: 0, noTarget: 0, publishFailed: 0 },
    ]);
    expect(compute({ posts, rows, personaIds: [] }).networks).toEqual([]);
  });

  it('respects the persona, provider and account filters', () => {
    const posts = [post({ outcomes: [YT_OUTCOME, IG_OUTCOME, THREADS_OUTCOME] })];
    expect(compute({ posts, query: query({ provider: 'instagram' }) }).items.map((item) => item.provider))
      .toEqual(['instagram']);
    expect(compute({ posts, query: query({ accountId: 'th1' }) }).items.map((item) => item.provider))
      .toEqual(['threads']);
    expect(compute({ posts, query: query({ personaId: 'other-persona' }) }).items).toEqual([]);
    expect(compute({ posts, query: query({ personaId: '^@none' }) }).items).toEqual([]);
  });

  it('reports providers it does not know instead of dropping them', () => {
    const { items, unknownProviders } = compute({
      posts: [post({ outcomes: [{ provider: 'tiktok', accountId: 'a', status: 'published', postId: 'p' }] })],
    });
    expect(items).toEqual([]);
    expect(unknownProviders).toEqual(['tiktok']);
  });

  it('skips posts older than the 31-day lookback', () => {
    const { items } = compute({ posts: [post({ publishedAt: '2026-09-20T12:00:00.000Z' })] });
    expect(items).toEqual([]);
  });

  it('caps items at the row limit, newest first, and flags truncation', () => {
    const posts = Array.from({ length: METRICS_ROW_LIMIT + 1 }, (_, index) => post({
      id: `post-${index}`,
      publishedAt: '2026-10-19T12:00:00.000Z',
    }));
    const { items, networks, truncated } = compute({ posts });
    expect(items).toHaveLength(METRICS_ROW_LIMIT);
    expect(truncated).toBe(true);
    expect(items[0]?.postId).toBe('post-0');
    expect(networks).toEqual([{
      provider: 'youtube', collected: 0, waiting: METRICS_ROW_LIMIT + 1, missed: 0, noTarget: 0, publishFailed: 0,
    }]);
  });
});

function fakeClient(tables: Record<string, { data: unknown; error: unknown; reject?: Error }>) {
  const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'gte', 'in', 'order']) {
      builder[method] = vi.fn((...args: unknown[]) => { calls.push({ table, method, args }); return builder; });
    }
    builder.limit = vi.fn(async (...args: unknown[]) => {
      calls.push({ table, method: 'limit', args });
      const entry = tables[table] ?? { data: [], error: null };
      if (entry.reject !== undefined) throw entry.reject;
      return entry;
    });
    return builder;
  });
  return { client: { from } as unknown as SupabaseClient, calls, from };
}

describe('fetchCoverage', () => {
  function postRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: 'post-1', schedule_id: 'sched-1', user_id: 'user-1', status: 'published',
      published_at: '2026-10-19T12:00:00.000Z', publish_outcomes: [YT_OUTCOME],
      ...overrides,
    };
  }

  it('reads the user posts, their personas, the done marks and the window rows', async () => {
    const { client, calls, from } = fakeClient({
      scheduled_posts: {
        data: [{
          id: 'post-1', schedule_id: 'sched-1', user_id: 'user-1', status: 'published',
          published_at: '2026-10-19T12:00:00.000Z', publish_outcomes: [YT_OUTCOME, IG_FAILED_OUTCOME],
        }],
        error: null,
      },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: [], error: null },
    });
    const { items, truncated } = await fetchCoverage(client, 'user-1', query(), NOW);

    expect(from).toHaveBeenCalledWith('scheduled_posts');
    expect(from).toHaveBeenCalledWith('schedules');
    expect(from).toHaveBeenCalledWith('post_metrics_done');
    expect(from).toHaveBeenCalledWith('post_metrics');
    expect(calls).toContainEqual({ table: 'scheduled_posts', method: 'eq', args: ['user_id', 'user-1'] });
    expect(calls).toContainEqual({ table: 'scheduled_posts', method: 'eq', args: ['status', 'published'] });
    expect(calls).toContainEqual({ table: 'post_metrics_done', method: 'eq', args: ['metrics_window', '3d'] });
    expect(calls).toContainEqual({ table: 'post_metrics', method: 'eq', args: ['metrics_window', '3d'] });
    expect(truncated).toBe(false);
    expect(items).toEqual([
      expect.objectContaining({ provider: 'youtube', reason: 'retrying', personaId: PERSONA }),
      expect.objectContaining({ provider: 'instagram', reason: 'publish-failed', externalId: null }),
    ]);
  });

  it('uses a null persona when the post schedule is gone', async () => {
    const { client } = fakeClient({
      scheduled_posts: {
        data: [{
          id: 'post-1', schedule_id: 'sched-gone', user_id: 'user-1', status: 'published',
          published_at: '2026-10-19T12:00:00.000Z', publish_outcomes: [YT_OUTCOME],
        }],
        error: null,
      },
      schedules: { data: [], error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: [], error: null },
    });
    const { items } = await fetchCoverage(client, 'user-1', query(), NOW);
    expect(items[0]?.personaId).toBeNull();
  });

  it('drops out-of-scope personas when the caller passes a persona scope', async () => {
    const { client } = fakeClient({
      scheduled_posts: {
        data: [
          {
            id: 'post-own', schedule_id: 'sched-own', user_id: 'user-1', status: 'published',
            published_at: '2026-10-19T12:00:00.000Z', publish_outcomes: [YT_OUTCOME],
          },
          {
            id: 'post-other', schedule_id: 'sched-other', user_id: 'user-1', status: 'published',
            published_at: '2026-10-19T12:00:00.000Z', publish_outcomes: [YT_OUTCOME],
          },
        ],
        error: null,
      },
      schedules: {
        data: [
          { id: 'sched-own', persona_id: PERSONA },
          { id: 'sched-other', persona_id: 'other-persona' },
        ],
        error: null,
      },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: [], error: null },
    });
    const { items, networks } = await fetchCoverage(client, 'user-1', query(), NOW, { personaIds: [PERSONA] });
    expect(items.map((item) => item.postId)).toEqual(['post-own']);
    expect(networks).toEqual([{
      provider: 'youtube', collected: 0, waiting: 1, missed: 0, noTarget: 0, publishFailed: 0,
    }]);
  });

  it('hides a persona-less post (deleted schedule) from a scoped caller', async () => {
    const { client } = fakeClient({
      scheduled_posts: {
        data: [
          {
            id: 'post-own', schedule_id: 'sched-own', user_id: 'user-1', status: 'published',
            published_at: '2026-10-19T12:00:00.000Z', publish_outcomes: [YT_OUTCOME],
          },
          {
            id: 'post-orphan', schedule_id: 'sched-gone', user_id: 'user-1', status: 'published',
            published_at: '2026-10-19T12:00:00.000Z', publish_outcomes: [YT_OUTCOME],
          },
        ],
        error: null,
      },
      schedules: { data: [{ id: 'sched-own', persona_id: PERSONA }], error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: [], error: null },
    });
    const { items } = await fetchCoverage(client, 'user-1', query(), NOW, { personaIds: [PERSONA] });
    expect(items.map((item) => item.postId)).toEqual(['post-own']);
  });

  it('reads only the schedules the posts reference, so a scoped key cannot leak a post past a cap', async () => {
    const { client, calls } = fakeClient({
      scheduled_posts: {
        data: [{
          id: 'post-1', schedule_id: 'sched-1', user_id: 'user-1', status: 'published',
          published_at: '2026-10-19T12:00:00.000Z', publish_outcomes: [YT_OUTCOME],
        }],
        error: null,
      },
      schedules: { data: [{ id: 'sched-1', persona_id: 'other-persona' }], error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: [], error: null },
    });
    const { items } = await fetchCoverage(client, 'user-1', query(), NOW, { personaIds: [PERSONA] });
    expect(items).toEqual([]);
    expect(calls).toContainEqual({ table: 'schedules', method: 'in', args: ['id', ['sched-1']] });
    expect(calls).not.toContainEqual({ table: 'schedules', method: 'limit', args: [1000] });
  });

  it('skips the done-marks and rows reads when the user has no posts in scope', async () => {
    const { client, from } = fakeClient({
      scheduled_posts: { data: [], error: null },
      schedules: { data: [], error: null },
    });
    const { items, truncated } = await fetchCoverage(client, 'user-1', query(), NOW);
    expect(items).toEqual([]);
    expect(truncated).toBe(false);
    expect(from).not.toHaveBeenCalledWith('post_metrics_done');
    expect(from).not.toHaveBeenCalledWith('post_metrics');
  });

  it('throws when a read fails, so the route can degrade instead of failing the page', async () => {
    const { client } = fakeClient({
      scheduled_posts: { data: null, error: { message: 'boom' } },
      schedules: { data: [], error: null },
    });
    await expect(fetchCoverage(client, 'user-1', query(), NOW)).rejects.toThrow('coverage posts lookup failed: boom');
  });

  it('throws when the schedules read fails', async () => {
    const { client } = fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: null, error: { message: 'boom' } },
    });
    await expect(fetchCoverage(client, 'user-1', query(), NOW)).rejects.toThrow('coverage schedules lookup failed: boom');
  });

  it('keeps the schedules error when a later read rejects on transport', async () => {
    const { client } = fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: null, error: { message: 'boom' } },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: null, error: null, reject: new Error('socket hang up') },
    });
    await expect(fetchCoverage(client, 'user-1', query(), NOW)).rejects.toThrow('coverage schedules lookup failed: boom');
  });

  it('throws when the done-marks read fails', async () => {
    const { client } = fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
      post_metrics_done: { data: null, error: { message: 'boom' } },
    });
    await expect(fetchCoverage(client, 'user-1', query(), NOW)).rejects.toThrow('coverage done lookup failed: boom');
  });

  it('throws when the rows read fails', async () => {
    const { client } = fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: null, error: { message: 'boom' } },
    });
    await expect(fetchCoverage(client, 'user-1', query(), NOW)).rejects.toThrow('coverage rows lookup failed: boom');
  });

  it('treats non-array reads as empty', async () => {
    const { client } = fakeClient({
      scheduled_posts: { data: 'junk', error: null },
      schedules: { data: [], error: null },
    });
    const empty = await fetchCoverage(client, 'user-1', query(), NOW);
    expect(empty).toEqual({ items: [], networks: [], truncated: false });

    const noPersonas = fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: 'junk', error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: [], error: null },
    });
    const { items: noPersonaItems } = await fetchCoverage(noPersonas.client, 'user-1', query(), NOW);
    expect(noPersonaItems[0]?.personaId).toBeNull();

    const noDone = fakeClient({
      scheduled_posts: { data: [postRecord({ published_at: '2026-10-16T12:00:00.000Z' })], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
      post_metrics_done: { data: 'junk', error: null },
      post_metrics: { data: [], error: null },
    });
    const { items: missedItems } = await fetchCoverage(noDone.client, 'user-1', query(), NOW);
    expect(missedItems[0]?.reason).toBe('missed');

    const noRows = fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: 'junk', error: null },
    });
    const { items: retryingItems } = await fetchCoverage(noRows.client, 'user-1', query(), NOW);
    expect(retryingItems).toHaveLength(1);
    expect(retryingItems[0]?.reason).toBe('retrying');
  });

  it('treats a non-string persona id as no persona', async () => {
    const { client } = fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: 123 }], error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: [], error: null },
    });
    const { items } = await fetchCoverage(client, 'user-1', query(), NOW);
    expect(items[0]?.personaId).toBeNull();
  });

  it('skips schedule rows with a non-string id', async () => {
    const { client } = fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: [{ id: 123, persona_id: PERSONA }, { id: 'sched-1', persona_id: PERSONA }], error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: [], error: null },
    });
    const { items } = await fetchCoverage(client, 'user-1', query(), NOW);
    expect(items[0]?.personaId).toBe(PERSONA);
  });

  it('treats a non-string schedule id as no persona', async () => {
    const { client, from } = fakeClient({
      scheduled_posts: { data: [postRecord({ schedule_id: 123 })], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: [], error: null },
    });
    const { items } = await fetchCoverage(client, 'user-1', query(), NOW);
    expect(items[0]?.personaId).toBeNull();
    expect(from).not.toHaveBeenCalledWith('schedules');
  });

  it('treats non-array publish outcomes as no outcomes', async () => {
    const { client } = fakeClient({
      scheduled_posts: { data: [postRecord({ publish_outcomes: 'junk' })], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: [], error: null },
    });
    const { items } = await fetchCoverage(client, 'user-1', query(), NOW);
    expect(items).toEqual([]);
  });

  it('skips posts with a missing id or publish date, and stops when none remain', async () => {
    const { client, from } = fakeClient({
      scheduled_posts: {
        data: [{
          schedule_id: 'sched-1', user_id: 'user-1', status: 'published',
          published_at: '2026-10-19T12:00:00.000Z', publish_outcomes: [YT_OUTCOME],
        }],
        error: null,
      },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
    });
    const { items, truncated } = await fetchCoverage(client, 'user-1', query(), NOW);
    expect(items).toEqual([]);
    expect(truncated).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      '[metrics-coverage] skipped post with missing id or published_at',
      { postId: undefined },
    );
    expect(from).not.toHaveBeenCalledWith('post_metrics_done');
  });

  it('reads a done mark as no-target for a closed window', async () => {
    const { client } = fakeClient({
      scheduled_posts: { data: [postRecord({ published_at: '2026-10-16T12:00:00.000Z' })], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
      post_metrics_done: { data: [{ post_id: 'post-1' }, { post_id: 123 }], error: null },
      post_metrics: { data: [], error: null },
    });
    const { items } = await fetchCoverage(client, 'user-1', query(), NOW);
    expect(items).toHaveLength(1);
    expect(items[0]?.reason).toBe('no-target');
  });

  it('skips rows with an unknown provider or a missing id, and warns', async () => {
    const { client } = fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: {
        data: [
          { post_id: 'post-1', provider: 'tiktok', external_id: 't1' },
          { post_id: 'post-1', provider: 'youtube', external_id: null },
          { post_id: 'post-1', provider: 'youtube', external_id: 'abc123' },
        ],
        error: null,
      },
    });
    const { items } = await fetchCoverage(client, 'user-1', query(), NOW);
    expect(items).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      '[metrics-coverage] skipped row with unknown provider or missing id',
      { provider: 'tiktok' },
    );
  });

  it('warns when the rows read hits its cap', async () => {
    const rows = Array.from({ length: 5000 }, (_, i) => ({
      post_id: 'post-1', provider: 'youtube', external_id: `v${i}`,
    }));
    const { client } = fakeClient({
      scheduled_posts: { data: [postRecord()], error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: rows, error: null },
    });
    const { items } = await fetchCoverage(client, 'user-1', query(), NOW);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ provider: 'youtube', externalId: 'abc123', reason: 'retrying' });
    expect(logger.warn).toHaveBeenCalledWith(
      '[metrics-coverage] rows read hit its cap; coverage may overstate missing snapshots',
      { userId: 'user-1', window: '3d' },
    );
  });

  it('warns about unknown providers in publish outcomes', async () => {
    const { client } = fakeClient({
      scheduled_posts: {
        data: [postRecord({ publish_outcomes: [{ provider: 'tiktok', accountId: 'a', status: 'published', postId: 'p' }] })],
        error: null,
      },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: [], error: null },
    });
    const { items } = await fetchCoverage(client, 'user-1', query(), NOW);
    expect(items).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      '[metrics-coverage] unknown provider in publish outcomes',
      { provider: 'tiktok' },
    );
  });

  it('flags truncation when more posts than the cap exist', async () => {
    const posts = Array.from({ length: METRICS_ROW_LIMIT + 1 }, (_, i) => postRecord({ id: `post-${i}` }));
    const { client } = fakeClient({
      scheduled_posts: { data: posts, error: null },
      schedules: { data: [{ id: 'sched-1', persona_id: PERSONA }], error: null },
      post_metrics_done: { data: [], error: null },
      post_metrics: { data: [], error: null },
    });
    const { truncated, networks } = await fetchCoverage(client, 'user-1', query(), NOW);
    expect(truncated).toBe(true);
    expect(networks).toEqual([{
      provider: 'youtube', collected: 0, waiting: METRICS_ROW_LIMIT, missed: 0, noTarget: 0, publishFailed: 0,
    }]);
  });
});
