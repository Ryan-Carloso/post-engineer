import { createNativePublisherDeps } from '@/lib/publisher/native-wiring';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { ATTEMPT_LEASE_SECONDS, WAKEUP_ATTEMPT_LEASE_SECONDS, WAKEUP_WORK_BUDGET_MS } from '@/lib/publisher/constants';
import { blankOutcome } from '@/lib/publisher/outcomes';
import { publishSlotAccounts, type PublishFn, type SlotMedia } from '@/lib/publisher/publish-accounts';
import { answerFiredSlot, type RunOneDeps } from '@/lib/publisher/run-one';
import type { AccountOutcome, PublishSlot } from '@/lib/publisher/types';
import type { PublishContentResult } from '@/lib/upload/publish-content';
import { NOW, SLOT_ID, emptyAccountIds, makeSchedule, makeSlot } from './helpers';

const MEDIA: SlotMedia = { name: 'clip.mp4', bytes: new Uint8Array([1, 2, 3]), contentType: 'video/mp4' };
const SIX_MINUTES = new Date(NOW.getTime() + WAKEUP_ATTEMPT_LEASE_SECONDS * 1000).toISOString();
const HALF_AN_HOUR = new Date(NOW.getTime() + ATTEMPT_LEASE_SECONDS * 1000).toISOString();

function completed(results: Array<Record<string, unknown>>): PublishContentResult {
  return { ok: true, response: { success: results.some((item) => item.success === true), results: results as never } };
}

function youtubeSlot(outcomes: AccountOutcome[] = [], resumed = false): PublishSlot {
  return makeSlot({
    outcomes,
    resumed,
    attempts: 1,
    schedule: makeSchedule({ providers: ['youtube'], accountIds: { ...emptyAccountIds(), youtube: ['yt-1'] } }),
  });
}

function round(slot: PublishSlot, publish: PublishFn, leaseSeconds: number) {
  const order: string[] = [];
  const persisted: Array<{ outcomes: AccountOutcome[]; fields: Record<string, unknown> }> = [];
  const syncAlarm = vi.fn(async () => {
    order.push('sync');
  });
  const run = () =>
    publishSlotAccounts({
      slot,
      media: MEDIA,
      title: 'Porto in one minute',
      description: 'A short guide',
      publish,
      persistOutcomes: async (outcomes, fields) => {
        order.push('persist');
        persisted.push({ outcomes: JSON.parse(JSON.stringify(outcomes)), fields });
      },
      clock: () => NOW,
      logId: 'log-1',
      leaseSeconds,
      syncAlarm,
      wait: { signal: AbortSignal.timeout(WAKEUP_WORK_BUDGET_MS), deadline: new Date(NOW.getTime() + WAKEUP_WORK_BUDGET_MS) },
    });
  return { run, order, persisted };
}

const published = (): PublishFn => vi.fn(async () => completed([{ accountId: 'yt-1', success: true, videoUrl: 'https://yt/1' }]));

describe('the attempt lease the provider round parks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('parks the six minute wakeup lease and re-syncs the alarm right after it', async () => {
    const { run, order, persisted } = round(youtubeSlot(), published(), WAKEUP_ATTEMPT_LEASE_SECONDS);
    await run();
    expect(persisted[0]?.fields.publish_not_before).toBe(SIX_MINUTES);
    expect(order.indexOf('sync')).toBe(order.indexOf('persist') + 1);
  });

  it('keeps the half hour lease in interval mode', async () => {
    const { run, persisted } = round(youtubeSlot(), published(), ATTEMPT_LEASE_SECONDS);
    await run();
    expect(persisted[0]?.fields.publish_not_before).toBe(HALF_AN_HOUR);
  });
});

describe('a killed invocation resumed at the watchdog', () => {
  const pending = { id: 'container-1', checks: 1, firstCheckAt: NOW.toISOString() };
  const parked: AccountOutcome = {
    ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1),
    pendingRemote: pending,
    retryAt: new Date(NOW.getTime() - 1000).toISOString(),
    ledgerClaim: { scopeKey: `slot:${SLOT_ID}:video:clip.mp4`, claimToken: 'token-1' },
  };

  it('resumes the stored upload instead of posting the account again', async () => {
    const seen: Array<{ resume: unknown; intents: unknown }> = [];
    const publish = vi.fn<PublishFn>(async (input) => {
      seen.push({ resume: input.waits?.call?.resumeFor('yt-1'), intents: input.ledgerIntents });
      return completed([{ accountId: 'yt-1', success: true, videoUrl: 'https://yt/1' }]);
    });
    const { run, persisted } = round(youtubeSlot([parked], true), publish, WAKEUP_ATTEMPT_LEASE_SECONDS);
    const result = await run();

    expect(seen).toEqual([{ resume: pending, intents: { 'yt-1': { previousToken: 'token-1' } } }]);
    expect(persisted[0]?.fields.publish_not_before).toBe(SIX_MINUTES);
    expect(result.anyPublished).toBe(true);
    expect(publish).toHaveBeenCalledTimes(1);
  });
});

describe('a hop that parks work', () => {
  const remote = { id: 'container-2', checks: 1, firstCheckAt: NOW.toISOString() };

  it('keeps the claim token in the outcome and renews the ledger until the next check', async () => {
    const renew = vi.fn(async () => true);
    const publish = vi.fn<PublishFn>(async () => ({
      ok: true,
      response: {
        success: false,
        results: [
          {
            accountId: 'yt-1',
            success: false,
            error: 'Instagram container is still processing',
            errorCode: 'publish_processing',
            pendingRemote: remote,
          },
        ],
      } as never,
      ledgerClaims: [{ accountId: 'yt-1', claimToken: 'token-1', scopeKey: `slot:${SLOT_ID}:video:clip.mp4` }],
    }));
    const persisted: Array<{ outcomes: AccountOutcome[] }> = [];
    await publishSlotAccounts({
      slot: youtubeSlot(),
      media: MEDIA,
      title: 'Porto in one minute',
      description: 'A short guide',
      publish,
      persistOutcomes: async (outcomes) => {
        persisted.push({ outcomes: JSON.parse(JSON.stringify(outcomes)) });
      },
      clock: () => NOW,
      logId: 'log-1',
      leaseSeconds: WAKEUP_ATTEMPT_LEASE_SECONDS,
      renewLedger: renew,
    });

    const parked = persisted.at(-1)?.outcomes[0];
    expect(parked?.ledgerClaim).toEqual({ scopeKey: `slot:${SLOT_ID}:video:clip.mp4`, claimToken: 'token-1' });
    expect(renew).toHaveBeenCalledWith({
      scopeKey: `slot:${SLOT_ID}:video:clip.mp4`,
      provider: 'youtube',
      accountId: 'yt-1',
      claimToken: 'token-1',
      until: new Date(parked?.retryAt ?? ''),
      now: NOW,
    });
  });
});

describe('a hop whose result the ledger already recorded', () => {
  const remote = { id: 'job-1', checks: 1, firstCheckAt: NOW.toISOString() };
  const claim = { scopeKey: `slot:${SLOT_ID}:video:clip.mp4`, claimToken: 'token-1' };

  async function runHop(result: Record<string, unknown>) {
    const renew = vi.fn(async () => true);
    const slot = youtubeSlot([
      {
        ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1),
        pendingRemote: remote,
        retryAt: new Date(NOW.getTime() - 1000).toISOString(),
        ledgerClaim: claim,
      },
    ], true);
    await publishSlotAccounts({
      slot,
      media: MEDIA,
      title: 'Porto in one minute',
      description: 'A short guide',
      publish: async () => ({
        ok: true,
        response: { success: false, results: [{ accountId: 'yt-1', success: false, ...result }] } as never,
        ledgerClaims: [{ accountId: 'yt-1', claimToken: 'token-2', scopeKey: claim.scopeKey }],
      }),
      persistOutcomes: async () => undefined,
      clock: () => NOW,
      logId: 'log-1',
      leaseSeconds: WAKEUP_ATTEMPT_LEASE_SECONDS,
      renewLedger: renew,
    });
    return { renew, outcome: slot.outcomes[0] };
  }

  it('does not renew the claim of an account that failed and waits for a retry', async () => {
    const { renew, outcome } = await runHop({ error: 'fetch failed', errorCode: 'transient' });
    expect(outcome?.status).toBe('retrying');
    expect(outcome?.pendingRemote).toEqual(remote);
    expect(renew).not.toHaveBeenCalled();
  });

  it('keeps the newest claim token for the next hop after that failure', async () => {
    const { outcome } = await runHop({ error: 'fetch failed', errorCode: 'transient' });
    expect(outcome?.ledgerClaim).toEqual({ scopeKey: claim.scopeKey, claimToken: 'token-2' });
  });

  it('still renews the claim while the network is processing', async () => {
    const { renew } = await runHop({ error: 'still processing', errorCode: 'publish_processing', pendingRemote: remote });
    expect(renew).toHaveBeenCalledTimes(1);
  });
});

function firedDeps(): { deps: RunOneDeps; claim: ReturnType<typeof vi.fn>; order: string[]; sync: ReturnType<typeof vi.fn> } {
  const order: string[] = [];
  const sync = vi.fn(async () => {
    order.push('sync');
  });
  const claim = vi.fn<RunOneDeps['claims']['claimSlotById']>(async () => ({
    outcome: 'claimed',
    slot: youtubeSlot([{ ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1), status: 'published' }], true),
  }));
  const deps: RunOneDeps = {
    claims: { claimSlotById: claim, expireInactiveSlot: vi.fn(async () => null) },
    store: {} as never,
    publishSlot: vi.fn(async () => {
      order.push('publish');
      return true;
    }),
    failSlot: vi.fn(async () => undefined),
    clock: () => NOW,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    leaseSeconds: WAKEUP_ATTEMPT_LEASE_SECONDS,
    syncDispatch: sync,
    native: createNativePublisherDeps(() => NOW, {} as never),
  };
  return { deps, claim, order, sync };
}

describe('the watchdog the Worker holds', () => {
  it('claims for the six minute lease and arms the alarm before answering', async () => {
    const { deps, claim, order } = firedDeps();
    const answer = await answerFiredSlot(deps, SLOT_ID, 4);
    expect(answer.status).toBe(202);
    expect(claim).toHaveBeenCalledWith(SLOT_ID, 4, NOW, WAKEUP_ATTEMPT_LEASE_SECONDS);
    expect(order).toEqual(['sync']);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(order).toEqual(['sync', 'publish', 'sync']);
  });
});
