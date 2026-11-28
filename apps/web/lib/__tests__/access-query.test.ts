import { beforeEach, describe, expect, it, vi } from 'vitest';

const readPublishUsage = vi.fn();

vi.mock('@/lib/publish-usage-action', () => ({ readPublishUsage: () => readPublishUsage() }));

import { fetchAccessStatus } from '../access-query';

const NOW = new Date('2026-11-20T12:00:00.000Z');

function usage(overrides: Record<string, unknown> = {}) {
  return {
    success: true,
    usage: {
      accessUntil: '2099-01-01T00:00:00+00:00',
      subscriptionStatus: 'beta',
      publishedThisMonth: 37,
      monthlyLimit: 200,
      ...overrides,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('fetchAccessStatus', () => {
  it('reads the access window and the month usage of the signed-in user', async () => {
    readPublishUsage.mockResolvedValue(usage());
    await expect(fetchAccessStatus(() => NOW)).resolves.toEqual({
      endsAt: '2099-01-01T00:00:00+00:00',
      active: true,
      reason: 'beta',
      publishedThisMonth: 37,
      monthlyLimit: 200,
    });
  });

  it('names a cancelled subscription as the reason', async () => {
    readPublishUsage.mockResolvedValue(usage({ accessUntil: '2026-11-20T11:00:00.000Z', subscriptionStatus: 'canceled' }));
    await expect(fetchAccessStatus(() => NOW)).resolves.toMatchObject({ active: false, reason: 'none' });
  });

  it('shows an account waiting for a beta seat as inactive', async () => {
    readPublishUsage.mockResolvedValue(usage({ accessUntil: '2026-11-20T12:00:00.000Z', subscriptionStatus: null, publishedThisMonth: 0 }));
    await expect(fetchAccessStatus(() => NOW)).resolves.toMatchObject({ active: false, reason: 'beta', publishedThisMonth: 0 });
  });

  it('returns null without a session', async () => {
    readPublishUsage.mockResolvedValue({ success: true, usage: null });
    await expect(fetchAccessStatus(() => NOW)).resolves.toBeNull();
    expect(readPublishUsage).toHaveBeenCalledTimes(1);
  });

  it('throws when the usage cannot be read', async () => {
    readPublishUsage.mockResolvedValue({ success: false, error: 'publish usage unavailable' });
    await expect(fetchAccessStatus(() => NOW)).rejects.toThrow('access lookup failed: publish usage unavailable');
  });

  it('passes through a beta count at the limit with the window still open', async () => {
    readPublishUsage.mockResolvedValue(usage({ publishedThisMonth: 200 }));
    const snapshot = await fetchAccessStatus(() => NOW);
    expect(snapshot?.active).toBe(true);
    expect(snapshot?.publishedThisMonth).toBe(200);
    expect(snapshot?.monthlyLimit).toBe(200);
  });

  it('keeps an active paid subscription active with the subscription reason', async () => {
    readPublishUsage.mockResolvedValue(usage({ accessUntil: '2027-01-01T00:00:00.000Z', subscriptionStatus: 'active' }));
    const snapshot = await fetchAccessStatus(() => NOW);
    expect(snapshot?.active).toBe(true);
    expect(snapshot?.reason).toBe('subscription');
  });
});
