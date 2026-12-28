import { describe, expect, it, vi } from 'vitest';
import { collectDailySnapshots, DAILY_SNAPSHOT_BUDGET_MS, type DailySnapshotDeps } from '../daily-snapshots';
import type { LivePost } from '../live-counts';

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
    now: () => NOW,
    logger: { warn: vi.fn(), info: vi.fn() },
  };
}

describe('collectDailySnapshots', () => {
  it('stores every counter network in one write and skips networks without counters', async () => {
    const d = deps([post('a', 'instagram'), post('b', 'threads'), post('c', 'pinterest')]);
    await expect(collectDailySnapshots(d, 'user-1')).resolves.toBe(2);
    expect(d.save).toHaveBeenCalledTimes(1);
    const [, rows, fetchedAt] = vi.mocked(d.save).mock.calls[0];
    expect(rows.map((row) => row.target.postId)).toEqual(['a', 'b']);
    expect(fetchedAt).toBe(NOW);
    expect(d.logger.warn).not.toHaveBeenCalled();
  });

  it('stores what it could read and reports the rest once', async () => {
    const d = deps([post('a', 'instagram'), post('b', 'threads'), post('c', 'threads')]);
    vi.mocked(d.counters.fetch).mockImplementation(async (_userId, target) => {
      if (target.provider === 'threads') throw new Error('timeout');
      return { views: 5, likes: 1, comments: 0, saves: null };
    });
    await expect(collectDailySnapshots(d, 'user-1')).resolves.toBe(1);
    expect(d.logger.warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      user_id: 'user-1', expected: 3, read: 1, failures: { 'threads:transient': 2 },
    });
  });

  it('stops at the time budget and keeps what was read', async () => {
    let clock = NOW.getTime();
    const d = { ...deps(Array.from({ length: 12 }, (_, index) => post(`p${index}`, 'instagram'))), now: () => new Date(clock) };
    vi.mocked(d.resolveTarget).mockImplementation(async (_userId, target) => {
      clock += DAILY_SNAPSHOT_BUDGET_MS / 5;
      return target;
    });
    await expect(collectDailySnapshots(d, 'user-1')).resolves.toBe(5);
    expect(d.save).toHaveBeenCalledTimes(1);
  });

  it('writes nothing for a user without posts to read, or whose account is gone', async () => {
    const empty = deps([]);
    await expect(collectDailySnapshots(empty, 'user-1')).resolves.toBe(0);
    const gone = deps([post('a', 'instagram')]);
    vi.mocked(gone.resolveTarget).mockResolvedValue(null);
    await expect(collectDailySnapshots(gone, 'user-1')).resolves.toBe(0);
    expect(empty.save).not.toHaveBeenCalled();
    expect(gone.save).not.toHaveBeenCalled();
  });
});
