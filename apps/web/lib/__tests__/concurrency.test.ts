import { describe, expect, it } from 'vitest';
import { mapWithConcurrency } from '../concurrency';

describe('mapWithConcurrency', () => {
  it('runs at most `limit` tasks at once and keeps the input order', async () => {
    let active = 0;
    let peak = 0;
    const results = await mapWithConcurrency([5, 1, 3, 2, 4], 2, async (value) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, value));
      active -= 1;
      return value * 2;
    });

    expect(results).toEqual([10, 2, 6, 4, 8]);
    expect(peak).toBe(2);
  });

  it('never drops work when the limit is below one', async () => {
    const seen: number[] = [];
    const results = await mapWithConcurrency([1, 2, 3], 0, async (value) => {
      seen.push(value);
      return value;
    });

    expect(results).toEqual([1, 2, 3]);
    expect(seen).toEqual([1, 2, 3]);
  });

  it('rejects when a task rejects instead of resolving partial results', async () => {
    await expect(
      mapWithConcurrency([1, 2, 3], 2, async (value) => {
        if (value === 2) throw new Error('signing failed');
        return value;
      }),
    ).rejects.toThrow('signing failed');
  });

  it('returns an empty list without running anything', async () => {
    let calls = 0;
    const results = await mapWithConcurrency([], 4, async () => {
      calls += 1;
      return 0;
    });

    expect(results).toEqual([]);
    expect(calls).toBe(0);
  });
});
