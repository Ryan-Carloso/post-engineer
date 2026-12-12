import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { findRepoRoot } from '@/test/repo-root';

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import {
  collectPostMetrics,
  createUserPostMetricsStore,
  postAgeSeconds,
  type DuePost,
  type PostMetricsDeps,
} from '../post-metrics';
import { USER_METRICS_BUDGET_MS, USER_METRICS_MAX_POSTS } from '../metrics-fire';

const YT_ENTRY = { provider: 'youtube', status: 'published', accountId: 'yt', videoUrl: 'https://www.youtube.com/watch?v=abc123' };

function due(id: string): DuePost {
  return {
    id, userId: 'user-1', publishedAt: '2026-10-18T12:00:00.000Z',
    publishOutcomes: [YT_ENTRY], window: '3d', collectedKeys: new Set(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('postAgeSeconds', () => {
  it('stores the real age of the post at the read', () => {
    expect(postAgeSeconds('2026-10-18T12:00:00.000Z', new Date('2026-10-21T13:00:00.000Z'))).toBe(262_800);
    expect(postAgeSeconds('2026-10-22T12:00:00.000Z', new Date('2026-10-21T12:00:00.000Z'))).toBe(0);
    expect(postAgeSeconds(null, new Date())).toBeNull();
    expect(postAgeSeconds('nope', new Date())).toBeNull();
  });
});

describe('collectPostMetrics limits', () => {
  it('reads one more post than the cap and stops once the budget is spent', async () => {
    let clock = Date.parse('2026-10-21T12:00:00.000Z');
    const deps: PostMetricsDeps = {
      listDuePosts: vi.fn(async () => [due('a'), due('b'), due('c'), due('d')]),
      fetchCounters: vi.fn(async () => {
        clock += 150_000;
        return { views: 1, likes: 0, comments: 0, saves: null };
      }),
      resolveTarget: vi.fn(async (_userId, target) => target),
      saveMetrics: vi.fn(async () => ({ promptVersionId: null })),
      markDone: vi.fn(async () => undefined),
      track: vi.fn(),
      now: () => new Date(clock),
      maxPosts: 3,
      budgetMs: USER_METRICS_BUDGET_MS,
    };
    const report = await collectPostMetrics(deps);
    expect(deps.listDuePosts).toHaveBeenCalledWith(expect.any(Date), 4);
    expect(report).toMatchObject({ checked: 2, recorded: 2, truncated: true });
  });

  it('gives the per-user run a 240 s budget', () => {
    expect(USER_METRICS_BUDGET_MS).toBe(240_000);
    expect(USER_METRICS_MAX_POSTS).toBeGreaterThan(0);
  });
});

describe('createUserPostMetricsStore', () => {
  it('reads only the due posts of that one user', async () => {
    const rpc = vi.fn(async () => ({
      data: [
        { post_id: 'p1', user_id: 'user-1', published_at: '2026-10-18T12:00:00.000Z', publish_outcomes: [YT_ENTRY], metrics_window: '3d', collected_keys: [] },
        { post_id: 'p2', user_id: 'user-2', published_at: '2026-10-18T12:00:00.000Z', publish_outcomes: [YT_ENTRY], metrics_window: '3d', collected_keys: [] },
      ],
      error: null,
    }));
    const store = createUserPostMetricsStore({ rpc } as unknown as SupabaseClient, 'user-1');
    const posts = await store.listDuePosts(new Date('2026-10-21T12:00:00.000Z'), 501);
    expect(rpc).toHaveBeenCalledWith('find_user_post_metrics_due', {
      p_user_id: 'user-1', p_now: '2026-10-21T12:00:00.000Z', p_limit: 501,
    });
    expect(posts.map((post) => post.id)).toEqual(['p1']);
  });

  it('throws when the RPC fails', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'boom' } }));
    const store = createUserPostMetricsStore({ rpc } as unknown as SupabaseClient, 'user-1');
    await expect(store.listDuePosts(new Date(), 10)).rejects.toThrow('due posts lookup failed: boom');
  });

  it('writes the real age next to each snapshot', async () => {
    const single = vi.fn(async () => ({ data: { prompt_version_id: null }, error: null }));
    const upsert = vi.fn((_row: unknown, _options: unknown) => ({ select: () => ({ single }) }));
    const store = createUserPostMetricsStore({ from: vi.fn(() => ({ upsert })) } as unknown as SupabaseClient, 'user-1');
    await store.saveMetrics({
      postId: 'p', userId: 'user-1', provider: 'youtube', accountId: 'a', externalId: 'v', window: '3d',
      ageSeconds: 260_000, views: 1, likes: 0, comments: 0, saves: null,
    });
    expect(upsert.mock.calls[0]?.[0]).toMatchObject({ metrics_window: '3d', age_seconds: 260_000 });
  });
});

describe('migration 119 (3d, 7d and 28d windows)', () => {
  const sql = readFileSync(
    join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '119_metrics-live-and-alarm.sql'),
    'utf8',
  );

  it('keeps old 24h rows readable and allows 3d', () => {
    expect(sql).toContain("check (metrics_window in ('24h', '3d', '7d', '28d'))");
  });

  it('collects 3d, 7d and 28d only, for the whole run and for one user', () => {
    for (const name of ['find_post_metrics_due', 'find_user_post_metrics_due', 'reset_post_metrics_windows']) {
      const fn = sql.slice(sql.indexOf(`create or replace function public.${name}(`));
      expect(fn, name).toContain("values ('3d', 72), ('7d', 168), ('28d', 672)");
      expect(fn.slice(0, fn.indexOf('$$;')), name).not.toContain("'24h'");
    }
  });

  it('keeps every new helper to the service role with a 30 s statement timeout', () => {
    for (const signature of [
      'find_user_post_metrics_due(uuid, timestamptz, integer)',
      'plan_metrics_alarm(uuid, timestamptz, boolean)',
      'claim_post_metrics_refresh(uuid, jsonb, timestamptz, interval, boolean)',
    ]) {
      expect(sql).toContain(`grant execute on function public.${signature} to service_role`);
      expect(sql).toContain(`revoke execute on function public.${signature} from public`);
    }
    expect(sql.match(/set statement_timeout = '30s'/g)?.length).toBe(4);
  });

  it('turns row-level security on for the latest readings, readable by their owner only', () => {
    expect(sql).toContain('alter table public.post_metrics_latest enable row level security');
    expect(sql).toContain('for select using (auth.uid() = user_id)');
  });
});
