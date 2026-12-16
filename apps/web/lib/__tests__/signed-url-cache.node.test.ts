import { describe, expect, it, vi } from 'vitest';
import { cachedSignedUrl } from '../signed-url-cache';

const CACHE_CAP = 10_000;

function freshSigner(): () => Promise<string> {
  let calls = 0;
  return async () => `https://signed.test/${String(++calls)}`;
}

describe('cachedSignedUrl', () => {
  it('requires nearly the full TTL by default and honors an explicit floor', async () => {
    vi.useFakeTimers();
    try {
      const defaultOwner = {}, explicitOwner = {};
      const defaultSign = freshSigner(), explicitSign = freshSigner();
      expect(await cachedSignedUrl(defaultOwner, 'a', 3600, defaultSign)).toBe('https://signed.test/1');
      vi.advanceTimersByTime(299_999);
      expect(await cachedSignedUrl(defaultOwner, 'a', 3600, defaultSign)).toBe('https://signed.test/1');
      vi.advanceTimersByTime(2);
      expect(await cachedSignedUrl(defaultOwner, 'a', 3600, defaultSign)).toBe('https://signed.test/2');
      expect(await cachedSignedUrl(explicitOwner, 'b', 3600, explicitSign, 3_000_000)).toBe('https://signed.test/1');
      vi.advanceTimersByTime(500_000);
      expect(await cachedSignedUrl(explicitOwner, 'b', 3600, explicitSign, 3_000_000)).toBe('https://signed.test/1');
      vi.advanceTimersByTime(101_000);
      expect(await cachedSignedUrl(explicitOwner, 'b', 3600, explicitSign, 3_000_000)).toBe('https://signed.test/2');
    } finally {
      vi.useRealTimers();
    }
  });

  it('evicts the oldest entry once the per-client cache exceeds its cap', async () => {
    const owner = {};
    const sign = vi.fn(async (key: string) => `https://signed.test/${key}`);
    for (let index = 0; index < CACHE_CAP; index += 1) {
      await cachedSignedUrl(owner, `k-${index}`, 3600, () => sign(`k-${index}`));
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
