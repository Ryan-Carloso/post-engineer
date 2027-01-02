import { describe, expect, it, vi } from 'vitest';
import { collectDailySnapshots, DAILY_SNAPSHOT_BUDGET_MS, type DailySnapshotDeps } from '../daily-snapshots';
import type { LivePost } from '../live-counts';
import { METRICS_NULL_REASONS } from '../snapshot-failure';

const NOW = new Date('2026-12-28T23:10:00.000Z');

function post(id: string, provider: string): LivePost {
  return {
    id, personaId: null, publishedAt: '2026-11-01T10:00:00.000Z',
    outcomes: [{ provider, accountId: 'acc', status: 'published', postId: `${id}-ext` }],
  };
}

function deps(posts: LivePost[]): DailySnapshotDeps {
  return {
    loadPosts: vi.fn(async () => posts),
    counters: { plan: vi.fn(), fetch: vi.fn(async () => ({ views: 5, likes: 1, comments: 0, saves: null })) },
    resolveTarget: vi.fn(async (_userId, target) => target),
    save: vi.fn(async () => undefined),
    lastSummaryAt: vi.fn(async () => null),
    track: vi.fn(),
    now: () => NOW,
    logger: { warn: vi.fn(), info: vi.fn() },
  };
}

describe('collectDailySnapshots', () => {
  it('stores counter networks, counts no-counters in expected and persists their reason', async () => {
    const d = deps([post('a', 'instagram'), post('b', 'threads'), post('c', 'wordpress')]);
    await expect(collectDailySnapshots(d, 'user-1')).resolves.toBe(2);
    expect(d.save).toHaveBeenCalledTimes(1);
    const [, rows, attempts, summaries, fetchedAt] = vi.mocked(d.save).mock.calls[0];
    expect(rows.map((row) => row.target.postId)).toEqual(['a', 'b']);
    expect(attempts).toEqual([
      { target: expect.objectContaining({ postId: 'c', provider: 'wordpress' }), reason: 'no_counters' },
    ]);
    expect(fetchedAt).toBe(NOW);
    expect(summaries).toEqual(expect.arrayContaining([
      expect.objectContaining({ provider: 'instagram', expected: 1, readCounters: 1, viewsReported: 1, failedByReason: {}, unresolved: 0, truncated: 0 }),
      expect.objectContaining({ provider: 'wordpress', expected: 1, readCounters: 0, viewsReported: 0, failedByReason: { no_counters: 1 }, unresolved: 0, truncated: 0 }),
    ]));
    expect(d.track).toHaveBeenCalledWith('metrics_daily_summary', expect.objectContaining({
      user_id: 'user-1', provider: 'wordpress', expected: 1, read_counters: 0,
      failed_by_reason: { no_counters: 1 }, unresolved: 0, truncated: 0,
    }));
    expect(d.logger.warn).not.toHaveBeenCalled();
  });

  it('reconciles failures and unresolved targets with a persisted reason each', async () => {
    const d = deps([post('a', 'instagram'), post('b', 'threads'), post('c', 'threads'), post('e', 'bluesky')]);
    vi.mocked(d.counters.fetch).mockImplementation(async (_userId, target) => {
      if (target.provider === 'threads') throw new Error('timeout');
      return { views: null, likes: 1, comments: 0, saves: null };
    });
    vi.mocked(d.resolveTarget).mockImplementation(async (_userId, target) =>
      target.provider === 'bluesky' ? null : target);
    await expect(collectDailySnapshots(d, 'user-1')).resolves.toBe(1);
    const [, rows, attempts, summaries] = vi.mocked(d.save).mock.calls[0];
    expect(rows).toHaveLength(1);
    expect(attempts).toEqual(expect.arrayContaining([
      { target: expect.objectContaining({ postId: 'b' }), reason: 'transient' },
      { target: expect.objectContaining({ postId: 'c' }), reason: 'transient' },
      { target: expect.objectContaining({ postId: 'e' }), reason: 'unresolved_target' },
    ]));
    for (const summary of summaries) {
      const failed = Object.values(summary.failedByReason).reduce((sum, count) => sum + count, 0);
      expect(summary.expected).toBe(summary.readCounters + failed + summary.unresolved + summary.truncated);
    }
    expect(summaries).toEqual(expect.arrayContaining([
      expect.objectContaining({ provider: 'instagram', readCounters: 1, viewsReported: 0 }),
      expect.objectContaining({ provider: 'threads', expected: 2, failedByReason: { transient: 2 } }),
      expect.objectContaining({ provider: 'bluesky', expected: 1, unresolved: 1, failedByReason: {} }),
    ]));
    expect(d.logger.warn).toHaveBeenCalledWith(
      '[metrics-daily] some posts were not read today',
      expect.objectContaining({ user_id: 'user-1', expected: 4, read: 1 }),
    );
  });

  it('stops at the time budget and counts the rest as truncated, never as a post reason', async () => {
    let clock = NOW.getTime();
    const d = { ...deps(Array.from({ length: 12 }, (_, index) => post(`p${index}`, 'instagram'))), now: () => new Date(clock) };
    vi.mocked(d.resolveTarget).mockImplementation(async (_userId, target) => {
      clock += DAILY_SNAPSHOT_BUDGET_MS / 5;
      return target;
    });
    await expect(collectDailySnapshots(d, 'user-1')).resolves.toBe(5);
    const [, , attempts, summaries] = vi.mocked(d.save).mock.calls[0];
    expect(attempts).toEqual([]);
    expect(summaries).toEqual([
      expect.objectContaining({ provider: 'instagram', expected: 12, readCounters: 5, truncated: 7 }),
    ]);
  });

  it('warns when the previous summary is older than 36 hours', async () => {
    const d = deps([post('a', 'instagram')]);
    vi.mocked(d.lastSummaryAt).mockResolvedValue(new Date(NOW.getTime() - 37 * 60 * 60 * 1000));
    await collectDailySnapshots(d, 'user-1');
    expect(d.logger.warn).toHaveBeenCalledWith(
      '[metrics-daily] no daily summary for over 36 hours',
      expect.objectContaining({ user_id: 'user-1', gap_hours: 37 }),
    );
  });

  it('still collects when the absence lookup fails', async () => {
    const d = deps([post('a', 'instagram')]);
    vi.mocked(d.lastSummaryAt).mockRejectedValue(new Error('relation missing'));
    await expect(collectDailySnapshots(d, 'user-1')).resolves.toBe(1);
    expect(d.save).toHaveBeenCalledTimes(1);
    expect(d.logger.warn).toHaveBeenCalledWith(
      '[metrics-daily] summary absence check failed; collection continues',
      expect.objectContaining({ user_id: 'user-1' }),
    );
  });

  it('does not warn on the first run or inside 36 hours', async () => {
    const first = deps([post('a', 'instagram')]);
    await collectDailySnapshots(first, 'user-1');
    expect(first.logger.warn).not.toHaveBeenCalled();
    const recent = deps([post('a', 'instagram')]);
    vi.mocked(recent.lastSummaryAt).mockResolvedValue(new Date(NOW.getTime() - 35 * 60 * 60 * 1000));
    await collectDailySnapshots(recent, 'user-1');
    expect(recent.logger.warn).not.toHaveBeenCalled();
  });

  it('writes nothing for a user without posts to read', async () => {
    const empty = deps([]);
    await expect(collectDailySnapshots(empty, 'user-1')).resolves.toBe(0);
    expect(empty.save).not.toHaveBeenCalled();
    expect(empty.track).not.toHaveBeenCalled();
  });

  it('keeps the null-reason taxonomy closed', () => {
    expect(METRICS_NULL_REASONS).toEqual([
      'not_reported', 'no_counters', 'pending', 'token_dead', 'account_gone',
      'media_gone', 'insights_unavailable', 'transient', 'unresolved_target',
    ]);
  });
});
