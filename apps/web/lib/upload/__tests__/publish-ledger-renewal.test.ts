import { describe, expect, it, vi } from 'vitest';
import { PUBLISH_LEDGER_LEASE_SECONDS } from '@/lib/upload/publish-ledger';
import { renewPublishLedger, renewalLeaseSeconds } from '@/lib/upload/publish-ledger-renewal';

const NOW = new Date('2026-11-27T12:00:00.000Z');

function mockSupabase(rpc: ReturnType<typeof vi.fn>) {
  return { rpc } as never;
}

describe('renewalLeaseSeconds', () => {
  it('covers the wait until the next check plus the ledger margin', () => {
    expect(renewalLeaseSeconds(new Date(NOW.getTime() + 15_000), NOW)).toBe(PUBLISH_LEDGER_LEASE_SECONDS + 15);
    expect(renewalLeaseSeconds(new Date(NOW.getTime() + 8 * 60_000), NOW)).toBe(
      PUBLISH_LEDGER_LEASE_SECONDS + 8 * 60,
    );
  });

  it('never asks for a lease shorter than the margin when the check is already due', () => {
    expect(renewalLeaseSeconds(new Date(NOW.getTime() - 60_000), NOW)).toBe(PUBLISH_LEDGER_LEASE_SECONDS);
  });
});

describe('renewPublishLedger', () => {
  it('renews the stored claim for the next check of this hop', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    const renewed = await renewPublishLedger(mockSupabase(rpc), {
      scopeKey: 'slot:s1:video:v.mp4',
      provider: 'youtube',
      accountId: 'yt-1',
      claimToken: 'token-1',
      until: new Date(NOW.getTime() + 120_000),
      now: NOW,
    });
    expect(renewed).toBe(true);
    expect(rpc).toHaveBeenCalledWith('touch_publish_ledger', {
      p_key: 'publish:slot:s1:video:v.mp4:youtube:yt-1',
      p_token: 'token-1',
      p_lease_seconds: PUBLISH_LEDGER_LEASE_SECONDS + 120,
    });
  });

  it('reports a lost claim instead of throwing', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: false, error: null });
    await expect(
      renewPublishLedger(mockSupabase(rpc), {
        scopeKey: 'slot:s1:video:v.mp4',
        provider: 'youtube',
        accountId: 'yt-1',
        claimToken: 'token-1',
        until: new Date(NOW.getTime() + 120_000),
        now: NOW,
      }),
    ).resolves.toBe(false);
  });
});
