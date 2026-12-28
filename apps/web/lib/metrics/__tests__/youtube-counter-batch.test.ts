import { describe, expect, it, vi } from 'vitest';
import type { MetricsCounters, MetricsTarget } from '../post-metrics';
import { createCounterBatch } from '../youtube-counter-batch';

const counted = (views: number): MetricsCounters => ({ views, likes: 0, comments: 0, saves: null });
const video = (externalId: string, accountId = 'yt'): MetricsTarget => ({ provider: 'youtube', accountId, externalId });

describe('createCounterBatch', () => {
  it('reads many videos of an account in one call per batch', async () => {
    const fetchMany = vi.fn(async (_user: string, _account: string, ids: readonly string[]) => new Map(ids.map((id) => [id, counted(id.length)])));
    const fetchOne = vi.fn(async () => counted(0));
    const batch = createCounterBatch(fetchMany, fetchOne, 2);
    const targets = [video('a'), video('bb'), video('ccc'), video('dddd'), video('z', 'other')];
    batch.plan(targets);
    const views = await Promise.all(targets.map(async (target) => (await batch.fetch('user-1', target)).views));
    expect(views).toEqual([1, 2, 3, 4, 0]);
    expect(fetchMany.mock.calls.map((call) => call[2])).toEqual([['a', 'bb'], ['ccc', 'dddd']]);
    expect(fetchOne).toHaveBeenCalledExactlyOnceWith('user-1', video('z', 'other'));
  });

  it('fails only the video YouTube left out of the answer', async () => {
    const batch = createCounterBatch(async () => new Map([['a', counted(3)]]), async () => counted(0), 50);
    batch.plan([video('a'), video('gone')]);
    await expect(batch.fetch('user-1', video('a'))).resolves.toEqual(counted(3));
    await expect(batch.fetch('user-1', video('gone'))).rejects.toThrow('Video not found');
  });

  it('reads the other networks one by one', async () => {
    const fetchOne = vi.fn(async () => counted(9));
    const batch = createCounterBatch(async () => new Map(), fetchOne, 50);
    const reel: MetricsTarget = { provider: 'instagram', accountId: 'ig', externalId: 'reel' };
    batch.plan([reel]);
    await expect(batch.fetch('user-1', reel)).resolves.toEqual(counted(9));
  });
});
