import { describe, expect, it, vi } from 'vitest';
import { cachedSignedUrl } from '../signed-url-cache';

const CACHE_CAP = 10_000;

describe('cachedSignedUrl', () => {
  it('defaults to requiring nearly the full TTL remaining', async () => {
    vi.useFakeTimers();
    try {
      const owner = {};
      let calls = 0;
      const sign = async () => {
        calls += 1;
        return `https://signed.test/${String(calls)}`;
      };
      expect(await cachedSignedUrl(owner, 'everywhere-else', 3600, sign)).toBe('https://signed.test/1');
      vi.advanceTimersByTime(299_999);
      expect(await cachedSignedUrl(owner, 'everywhere-else', 3600, sign)).toBe('https://signed.test/1');
      vi.advanceTimersByTime(2);
      expect(await cachedSignedUrl(owner, 'everywhere-else', 3600, sign)).toBe('https://signed.test/2');
    } finally {
      vi.useRealTimers();
    }
  });

  it('re-signs when the remaining URL lifetime drops below the required minimum', async () => {
    vi.useFakeTimers();
    try {
      const owner = {};
      let calls = 0;
      const sign = async () => {
        calls += 1;
        return `https://signed.test/${String(calls)}`;
      };
      expect(await cachedSignedUrl(owner, 'key', 3600, sign, 3_000_000)).toBe('https://signed.test/1');
      vi.advanceTimersByTime(500_000);
      expect(await cachedSignedUrl(owner, 'key', 3600, sign, 3_000_000)).toBe('https://signed.test/1');
      vi.advanceTimersByTime(101_000);
      expect(await cachedSignedUrl(owner, 'key', 3600, sign, 3_000_000)).toBe('https://signed.test/2');
    } finally {
      vi.useRealTimers();
    }
  });

  it('evicts the oldest entry once the per-client cache exceeds its cap', async () => {
    const owner = {};
    const sign = vi.fn(async (key: string) => `https://signed.test/${key}`);
    for (let index = 0; index < CACHE_CAP; index += 1) {
      const key = `k-${index}`;
      await cachedSignedUrl(owner, key, 3600, () => sign(key));
    }
    expect(sign).toHaveBeenCalledTimes(CACHE_CAP);

    await cachedSignedUrl(owner, 'k-extra', 3600, () => sign('k-extra'));
    expect(sign).toHaveBeenCalledTimes(CACHE_CAP + 1);

    await cachedSignedUrl(owner, 'k-1', 3600, () => sign('k-1'));
    expect(sign).toHaveBeenCalledTimes(CACHE_CAP + 1);

    await cachedSignedUrl(owner, 'k-0', 3600, () => sign('k-0'));
    expect(sign).toHaveBeenCalledTimes(CACHE_CAP + 2);
  });
});
