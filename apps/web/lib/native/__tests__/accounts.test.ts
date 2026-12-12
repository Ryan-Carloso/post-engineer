import { describe, expect, it } from 'vitest';
import {
  narrowNativeAccounts,
  nativeAccountStates,
  summarizeNativeAccounts,
} from '@/lib/native/accounts';

function outcome(overrides: Record<string, unknown> = {}, native: Record<string, unknown> = {}) {
  return {
    provider: 'youtube',
    accountId: 'acct-1',
    video: '',
    status: 'pending',
    attempts: 1,
    code: null,
    requiresUser: false,
    notice: null,
    error: null,
    retryAt: null,
    native: {
      network: 'youtube',
      remoteId: 'vid-1',
      publishAt: '2026-12-11T18:00:00.000Z',
      syncedVersion: 3,
      status: 'scheduled',
      ...native,
    },
    ...overrides,
  };
}

describe('nativeAccountStates', () => {
  it('summarizes a scheduled account with its publish time', () => {
    expect(nativeAccountStates([outcome()])).toEqual([
      {
        provider: 'youtube',
        accountId: 'acct-1',
        status: 'scheduled',
        publishAt: '2026-12-11T18:00:00.000Z',
        remoteUrl: null,
        outOfSyncReason: null,
        canResync: false,
      },
    ]);
  });

  it('offers a resync only for an out-of-sync account the network lets us delete', () => {
    const [state] = nativeAccountStates([
      outcome({}, { status: 'out_of_sync', outOfSyncReason: 'the network refused the edit', remoteUrl: 'https://youtu.be/vid-1' }),
    ]);
    expect(state).toMatchObject({
      status: 'out_of_sync',
      outOfSyncReason: 'the network refused the edit',
      remoteUrl: 'https://youtu.be/vid-1',
      canResync: true,
    });
    expect(nativeAccountStates([outcome({}, { status: 'cancelled' })])[0]?.canResync).toBe(false);
  });

  it('stops offering a resync once the network refused the delete', () => {
    const [state] = nativeAccountStates([
      outcome(
        { provider: 'facebook', accountId: 'page-1' },
        { network: 'facebook', status: 'out_of_sync', remoteUrl: 'https://www.facebook.com/1_2', resyncable: false },
      ),
    ]);
    expect(state).toMatchObject({
      status: 'out_of_sync',
      remoteUrl: 'https://www.facebook.com/1_2',
      canResync: false,
    });
  });

  it('keeps a first edit refusal resyncable so the delete can still be tried', () => {
    const [state] = nativeAccountStates([
      outcome(
        { provider: 'facebook', accountId: 'page-1' },
        { network: 'facebook', status: 'out_of_sync', outOfSyncReason: 'Facebook cannot reschedule a video' },
      ),
    ]);
    expect(state).toMatchObject({ canResync: true });
  });

  it('carries the confirmed account and its public URL', () => {
    const [state] = nativeAccountStates([
      outcome({ provider: 'fanvue', accountId: 'fan-1' }, { network: 'fanvue', status: 'confirmed', remoteUrl: 'https://fanvue.com/p/1' }),
    ]);
    expect(state).toMatchObject({ provider: 'fanvue', accountId: 'fan-1', status: 'confirmed', remoteUrl: 'https://fanvue.com/p/1', canResync: false });
  });

  it('skips outcomes without a native state, without an account and with a foreign network', () => {
    expect(nativeAccountStates(null)).toEqual([]);
    expect(nativeAccountStates([outcome({ native: undefined })])).toEqual([]);
    expect(nativeAccountStates([outcome({ accountId: '' })])).toEqual([]);
    expect(nativeAccountStates([outcome({}, { network: 'instagram' })])).toEqual([]);
    expect(nativeAccountStates(['nope', null, 3])).toEqual([]);
  });

  it('keeps one entry per network and account, the last state winning', () => {
    const states = nativeAccountStates([
      outcome(),
      outcome({}, { status: 'out_of_sync', publishAt: '2026-12-12T18:00:00.000Z' }),
      outcome({ provider: 'facebook', accountId: 'fb-1' }, { network: 'facebook' }),
    ]);
    expect(states).toHaveLength(2);
    expect(states[0]).toMatchObject({ provider: 'youtube', status: 'out_of_sync', publishAt: '2026-12-12T18:00:00.000Z' });
    expect(states[1]).toMatchObject({ provider: 'facebook', accountId: 'fb-1' });
  });
});

describe('summarizeNativeAccounts', () => {
  it('labels each account, falling back to the account id', () => {
    const states = nativeAccountStates([outcome(), outcome({ provider: 'facebook', accountId: 'fb-1' }, { network: 'facebook' })]);
    const summaries = summarizeNativeAccounts(states, new Map([['acct-1', 'Europa Na Estrada']]));
    expect(summaries.map((account) => account.accountLabel)).toEqual(['Europa Na Estrada', 'fb-1']);
  });
});

describe('narrowNativeAccounts', () => {
  const summary = {
    provider: 'youtube',
    accountId: 'acct-1',
    accountLabel: 'Europa Na Estrada',
    status: 'out_of_sync',
    publishAt: '2026-12-11T18:00:00.000Z',
    remoteUrl: 'https://youtu.be/vid-1',
    outOfSyncReason: 'the network refused the edit',
    canResync: true,
  };

  it('reads the response shape of the post detail', () => {
    expect(narrowNativeAccounts([summary])).toEqual([summary]);
    expect(narrowNativeAccounts(undefined)).toEqual([]);
    expect(narrowNativeAccounts('nope')).toEqual([]);
  });

  it('drops a resync flag the server set without an out-of-sync state', () => {
    expect(narrowNativeAccounts([{ ...summary, status: 'scheduled' }])[0]?.canResync).toBe(false);
  });

  it('trusts the server when it answers that the delete is unsupported', () => {
    expect(narrowNativeAccounts([{ ...summary, canResync: false }])[0]?.canResync).toBe(false);
  });

  it('refuses a foreign network, a bad status and a missing identifier', () => {
    expect(narrowNativeAccounts([{ ...summary, provider: 'instagram' }])).toEqual([]);
    expect(narrowNativeAccounts([{ ...summary, status: 'published' }])).toEqual([]);
    expect(narrowNativeAccounts([{ ...summary, accountId: '' }])).toEqual([]);
    expect(narrowNativeAccounts([{ ...summary, publishAt: 'not-a-date' }])).toEqual([]);
  });

  it('falls back to the account id for a missing label and drops a non-https URL', () => {
    expect(narrowNativeAccounts([{ ...summary, accountLabel: '' }])[0]?.accountLabel).toBe('acct-1');
    expect(narrowNativeAccounts([{ ...summary, remoteUrl: 'javascript:alert(1)' }])[0]?.remoteUrl).toBeNull();
  });
});
