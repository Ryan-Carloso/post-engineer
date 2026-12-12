import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  refreshTokenIfNeeded: vi.fn(),
  resyncTokenAlarm: vi.fn(async () => 'scheduled'),
  flushPostHog: vi.fn(async () => undefined),
}));

vi.mock('@/lib/social-token-refresh-deps', () => ({ refreshTokenIfNeeded: h.refreshTokenIfNeeded }));
vi.mock('@/lib/dispatch/token-alarm', () => ({ resyncTokenAlarm: h.resyncTokenAlarm }));
vi.mock('@/lib/posthog-server', () => ({ flushPostHog: h.flushPostHog }));

import { answerTokenFire } from '@/lib/dispatch/token-fire';

const ACCOUNT = '00000000-0000-4000-8000-0000000000c1';
const FIRED = new Date('2030-01-01T00:00:00.000Z');

beforeEach(() => vi.clearAllMocks());

describe('answerTokenFire', () => {
  it('refreshes the account with the later of now and the alarm time as the clock', async () => {
    h.refreshTokenIfNeeded.mockResolvedValue('refreshed');
    expect(await answerTokenFire(ACCOUNT, FIRED, new Date(FIRED.getTime() - 3))).toBe('refreshed');
    const [accountId, clock] = h.refreshTokenIfNeeded.mock.calls[0] as [string, () => Date];
    expect(accountId).toBe(ACCOUNT);
    expect(clock()).toEqual(FIRED);
    expect(h.resyncTokenAlarm).not.toHaveBeenCalled();
  });

  it('for an account refreshed elsewhere, moves the alarm past the fire instead of refreshing', async () => {
    h.refreshTokenIfNeeded.mockResolvedValue('not_due');
    expect(await answerTokenFire(ACCOUNT, FIRED, FIRED)).toBe('not_due');
    expect(h.resyncTokenAlarm).toHaveBeenCalledWith(ACCOUNT, FIRED);
    expect(h.flushPostHog).not.toHaveBeenCalled();
  });

  it('flushes analytics after a failed or unauthorized refresh', async () => {
    h.refreshTokenIfNeeded.mockResolvedValueOnce('failed').mockResolvedValueOnce('unauthorized');
    await answerTokenFire(ACCOUNT, FIRED, FIRED);
    await answerTokenFire(ACCOUNT, FIRED, FIRED);
    expect(h.flushPostHog).toHaveBeenCalledTimes(2);
  });
});
