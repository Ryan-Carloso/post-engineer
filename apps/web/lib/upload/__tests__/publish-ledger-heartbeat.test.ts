import { afterEach, describe, expect, it, vi } from 'vitest';
import { PUBLISH_LEDGER_LEASE_SECONDS } from '@/lib/upload/publish-ledger';
import { WAKEUP_ATTEMPT_LEASE_SECONDS } from '@/lib/publisher/constants';
import {
  PUBLISH_LEDGER_HEARTBEAT_MS,
  startLedgerHeartbeat,
  touchPublishLedger,
} from '@/lib/upload/publish-ledger-heartbeat';
import { renewalLeaseSeconds } from '@/lib/upload/publish-ledger-renewal';

function mockSupabase(rpc: ReturnType<typeof vi.fn>) {
  return { rpc } as never;
}

function withDispatchMode<T>(mode: string, run: () => Promise<T> | T): Promise<T> {
  const previous = process.env.PUBLISH_DISPATCH;
  process.env.PUBLISH_DISPATCH = mode;
  return Promise.resolve(run()).finally(() => {
    if (previous === undefined) delete process.env.PUBLISH_DISPATCH;
    else process.env.PUBLISH_DISPATCH = previous;
  });
}

const input = {
  scopeKey: 'slot:s1:video:v.mp4',
  provider: 'fanvue',
  accountId: 'acc-1',
  claimToken: 'token-1',
  leaseSeconds: PUBLISH_LEDGER_LEASE_SECONDS,
};

describe('touchPublishLedger', () => {
  it('renews the lease it is given with the claim token', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    await expect(touchPublishLedger(mockSupabase(rpc), input)).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith('touch_publish_ledger', {
      p_key: 'publish:slot:s1:video:v.mp4:fanvue:acc-1',
      p_token: 'token-1',
      p_lease_seconds: PUBLISH_LEDGER_LEASE_SECONDS,
    });
  });

  it('returns false instead of throwing when the touch is lost', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: false, error: null });
    await expect(touchPublishLedger(mockSupabase(rpc), input)).resolves.toBe(false);
    const failing = vi.fn().mockResolvedValue({ data: null, error: { message: 'db down' } });
    await expect(touchPublishLedger(mockSupabase(failing), input)).resolves.toBe(false);
  });
});

function partition() {
  return {
    scopeKey: 'slot:s1:video:v.mp4',
    provider: 'fanvue',
    granted: [
      { accountId: 'acc-1', claimToken: 'token-1' },
      { accountId: 'acc-2', claimToken: 'token-2' },
    ],
    replayed: [],
    waiting: [],
    formData: new FormData(),
  } as never;
}

describe('startLedgerHeartbeat', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('touches every granted claim on each beat and stops when told', async () => {
    await withDispatchMode('interval', async () => {
      vi.useFakeTimers();
      const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
      expect(PUBLISH_LEDGER_HEARTBEAT_MS).toBe(10 * 60 * 1000);

      const stop = startLedgerHeartbeat(mockSupabase(rpc), partition());
      await vi.advanceTimersByTimeAsync(PUBLISH_LEDGER_HEARTBEAT_MS);
      expect(rpc).toHaveBeenCalledTimes(2);
      expect(rpc).toHaveBeenCalledWith(
        'touch_publish_ledger',
        expect.objectContaining({ p_key: 'publish:slot:s1:video:v.mp4:fanvue:acc-1', p_token: 'token-1' }),
      );
      expect(rpc).toHaveBeenCalledWith(
        'touch_publish_ledger',
        expect.objectContaining({ p_key: 'publish:slot:s1:video:v.mp4:fanvue:acc-2', p_token: 'token-2' }),
      );

      stop();
      await vi.advanceTimersByTimeAsync(PUBLISH_LEDGER_HEARTBEAT_MS * 2);
      expect(rpc).toHaveBeenCalledTimes(2);
    });
  });

  it('never arms a timer in wakeup mode, where no invocation lives 10 minutes', async () => {
    await withDispatchMode('wakeup', async () => {
      vi.useFakeTimers();
      const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
      const stop = startLedgerHeartbeat(mockSupabase(rpc), partition());
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(PUBLISH_LEDGER_HEARTBEAT_MS * 3);
      expect(rpc).not.toHaveBeenCalled();
      stop();
    });
  });

  it('keeps the lease margin behind the next check, not a flat lease', () => {
    const now = new Date('2026-11-27T12:00:00.000Z');
    const until = new Date(now.getTime() + 15_000);
    expect(renewalLeaseSeconds(until, now)).toBe(PUBLISH_LEDGER_LEASE_SECONDS + 15);
    expect(WAKEUP_ATTEMPT_LEASE_SECONDS).toBeLessThan(PUBLISH_LEDGER_LEASE_SECONDS);
  });
});
