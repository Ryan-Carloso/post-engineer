import { describe, expect, it, vi } from 'vitest';
import type { NativeAdapter, NativeEdit, NativeTarget } from '@/lib/native/adapter';
import {
  assertNotFrozen,
  cancelNativeAccount,
  cancelNativeForSlot,
  clearNativeForReupload,
  resyncNativeAccount,
  syncNativeEdit,
  type NativeSyncDeps,
  type NativeSyncSlot,
} from '@/lib/native/sync';
import type { NativeFailureCode, NativeNetwork, NativeResult, NativeState, NativeStatus } from '@/lib/native/types';
import type { AccountOutcome } from '@/lib/publisher/types';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const PUBLISH_AT = '2026-12-20T18:00:00.000Z';

interface NativeFixture {
  network?: NativeNetwork;
  remoteId?: string;
  publishAt?: string;
  status?: NativeState['status'];
  syncedVersion?: number;
  remoteUrl?: string;
  outOfSyncReason?: string;
  resyncable?: boolean;
}

function outcomeOf(
  provider: string,
  accountId: string,
  native: NativeFixture | null,
  fields: Partial<AccountOutcome> = {},
): AccountOutcome {
  const base: AccountOutcome = {
    provider,
    accountId,
    video: '',
    status: 'scheduled',
    attempts: 1,
    code: null,
    requiresUser: false,
    notice: null,
    error: null,
    retryAt: null,
    ...fields,
  };
  if (native === null) return base;
  return {
    ...base,
    native: {
      network: native.network ?? (provider as NativeNetwork),
      remoteId: native.remoteId ?? 'remote-1',
      publishAt: native.publishAt ?? PUBLISH_AT,
      syncedVersion: native.syncedVersion ?? 1,
      status: native.status ?? 'scheduled',
      ...(native.remoteUrl === undefined ? {} : { remoteUrl: native.remoteUrl }),
      ...(native.outOfSyncReason === undefined ? {} : { outOfSyncReason: native.outOfSyncReason }),
      ...(native.resyncable === undefined ? {} : { resyncable: native.resyncable }),
    },
  };
}

function slotOf(overrides: Partial<NativeSyncSlot> = {}): NativeSyncSlot {
  return {
    id: 'slot-1',
    userId: 'user-1',
    slotAt: PUBLISH_AT,
    publishNotBefore: null,
    mediaKind: 'upload',
    title: 'Title',
    description: 'Copy',
    tags: ['tag-a'],
    outcomes: [outcomeOf('youtube', 'acct-yt', { remoteId: 'vid-1' })],
    ...overrides,
  };
}

interface Recording {
  updates: Array<{ target: NativeTarget; edit: NativeEdit; now: Date }>;
  removes: NativeTarget[];
  saved: Array<{ slotId: string; outcomes: AccountOutcome[] }>;
}

function failure(code: NativeFailureCode, message = `the network said ${code}`): NativeResult<never> {
  return { ok: false, code, message };
}

function harness(options: {
  update?: NativeResult<{ publishAt: Date }>;
  remove?: NativeResult<{ removed: true }>;
  read?: NativeResult<{ status: NativeStatus; url: string | null }>;
  clock?: Date;
} = {}): { deps: NativeSyncDeps; recording: Recording } {
  const recording: Recording = { updates: [], removes: [], saved: [] };
  const update = options.update ?? { ok: true, value: { publishAt: new Date(PUBLISH_AT) } };
  const remove = options.remove ?? { ok: true, value: { removed: true } };
  const adapter = (network: NativeNetwork): NativeAdapter => ({
    network,
    canDeleteRemote: true,
    remoteUrl: (target) => `https://example.test/${target.remoteId}`,
    async update(target, edit, now) {
      recording.updates.push({ target, edit, now });
      return update;
    },
    async remove(target) {
      recording.removes.push(target);
      return remove;
    },
    async read() {
      return options.read ?? { ok: true, value: { status: 'scheduled', url: null } };
    },
  });
  return {
    recording,
    deps: {
      adapter,
      saveOutcomes: async (slotId, outcomes) => {
        recording.saved.push({ slotId, outcomes: structuredClone(outcomes) });
      },
      clock: () => options.clock ?? NOW,
    },
  };
}

function harnessUpdates(
  updates: Array<NativeResult<{ publishAt: Date }>>,
): { deps: NativeSyncDeps; recording: Recording } {
  const recording: Recording = { updates: [], removes: [], saved: [] };
  let index = 0;
  const adapter = (network: NativeNetwork): NativeAdapter => ({
    network,
    canDeleteRemote: true,
    remoteUrl: (target) => `https://example.test/${target.remoteId}`,
    async update(target, edit, now) {
      recording.updates.push({ target, edit, now });
      const result: NativeResult<{ publishAt: Date }> =
        updates[index] ?? failure('transient', 'unexpected update');
      index += 1;
      return result;
    },
    async remove(target) {
      recording.removes.push(target);
      return { ok: true, value: { removed: true } };
    },
    async read() {
      return { ok: true, value: { status: 'scheduled', url: null } };
    },
  });
  return {
    recording,
    deps: {
      adapter,
      saveOutcomes: async (slotId, outcomes) => {
        recording.saved.push({ slotId, outcomes: structuredClone(outcomes) });
      },
      clock: () => NOW,
    },
  };
}

function nativeAt(slot: NativeSyncSlot, index = 0): NonNullable<AccountOutcome['native']> {
  const native = slot.outcomes[index]?.native;
  if (native === undefined) throw new Error('missing native state');
  return native;
}

describe('syncNativeEdit', () => {
  it('moves the time and the text on the network and records the new version', async () => {
    const slot = slotOf();
    const { deps, recording } = harness({ update: { ok: true, value: { publishAt: new Date('2026-12-24T21:30:00.000Z') } } });

    const result = await syncNativeEdit(
      { slot, edit: { slotAt: '2026-12-24T21:30:00.000Z', title: 'New title', description: 'New copy' } },
      deps,
    );

    expect(result).toEqual({ ok: true, outOfSync: [] });
    expect(recording.updates).toEqual([
      {
        target: { network: 'youtube', userId: 'user-1', accountId: 'acct-yt', remoteId: 'vid-1', kind: 'video' },
        edit: {
          publishAt: new Date('2026-12-24T21:30:00.000Z'),
          title: 'New title',
          description: 'New copy\n\nPublished with Post Engineer',
          tags: ['tag-a'],
        },
        now: NOW,
      },
    ]);
    expect(nativeAt(slot)).toMatchObject({
      publishAt: '2026-12-24T21:30:00.000Z',
      syncedVersion: 2,
      status: 'scheduled',
    });
    expect(slot.outcomes[0]?.nextEventAt).toBe('2026-12-24T21:15:00.000Z');
    expect(recording.saved).toHaveLength(1);
    expect(recording.saved[0]?.slotId).toBe('slot-1');
  });

  it('sends a thumbnail-only edit to YouTube, with the bytes and the unchanged publish time', async () => {
    const slot = slotOf();
    const { deps, recording } = harness();
    const thumbnail = { buffer: Buffer.from([0xff, 0xd8, 0xff]), contentType: 'image/jpeg' as const };

    const result = await syncNativeEdit({ slot, edit: { thumbnail } }, deps);

    expect(result).toEqual({ ok: true, outOfSync: [] });
    expect(recording.updates).toHaveLength(1);
    expect(recording.updates[0]?.edit).toMatchObject({
      publishAt: new Date(PUBLISH_AT),
      thumbnail,
    });
    expect(nativeAt(slot)).toMatchObject({ publishAt: PUBLISH_AT, syncedVersion: 2, status: 'scheduled' });
  });

  it('never hands a thumbnail to a network that has none', async () => {
    const slot = slotOf({ outcomes: [outcomeOf('facebook', 'acct-fb', { remoteId: '1_2' })] });
    const { deps, recording } = harness();

    await syncNativeEdit(
      { slot, edit: { slotAt: '2026-12-24T21:30:00.000Z', thumbnail: { buffer: Buffer.from([1]), contentType: 'image/jpeg' } } },
      deps,
    );

    expect(recording.updates[0]?.edit).not.toHaveProperty('thumbnail');
  });

  it('flags the account out of sync when the network cannot change the item', async () => {
    const slot = slotOf({ outcomes: [outcomeOf('facebook', 'acct-fb', { remoteId: '1_2' })] });
    const { deps, recording } = harness({ update: failure('unsupported', 'Facebook has no way to reschedule a post') });

    const result = await syncNativeEdit({ slot, edit: { slotAt: '2026-12-24T21:30:00.000Z' } }, deps);

    expect(result).toEqual({ ok: true, outOfSync: ['facebook'] });
    expect(nativeAt(slot)).toMatchObject({
      status: 'out_of_sync',
      publishAt: PUBLISH_AT,
      outOfSyncReason: 'Facebook has no way to reschedule a post',
    });
    expect(slot.outcomes[0]?.nextEventAt).toBeUndefined();
    expect(nativeAt(slot).resyncable).toBeUndefined();
    expect(recording.saved).toHaveLength(1);
  });

  it('treats a rejected or out-of-window update as out of sync, never as a silent success', async () => {
    for (const code of ['rejected', 'window'] as const) {
      const slot = slotOf();
      const { deps } = harness({ update: failure(code, `YouTube said ${code}`) });
      const result = await syncNativeEdit({ slot, edit: { title: 'Other' } }, deps);
      expect(result).toEqual({ ok: true, outOfSync: ['youtube'] });
      expect(nativeAt(slot).status).toBe('out_of_sync');
    }
  });

  it('refuses a transient failure and saves nothing', async () => {
    const slot = slotOf();
    const { deps, recording } = harness({ update: failure('transient', 'YouTube timed out') });

    const result = await syncNativeEdit({ slot, edit: { title: 'New title' } }, deps);

    expect(result).toMatchObject({ ok: false, refusal: { status: 502 } });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.message).toContain('YouTube');
      expect(result.refusal.message).toContain('YouTube timed out');
      expect(result.refusal.code).toBe('NATIVE_EDIT_REFUSED');
    }
    expect(recording.saved).toHaveLength(0);
    expect(nativeAt(slot)).toMatchObject({ publishAt: PUBLISH_AT, syncedVersion: 1, status: 'scheduled' });
  });
  it('commits and saves earlier remote edits before returning a later refusal', async () => {
    const slot = slotOf({
      outcomes: [
        outcomeOf('youtube', 'acct-yt', { remoteId: 'vid-1' }),
        outcomeOf('facebook', 'acct-fb', { remoteId: '1_2' }),
      ],
    });
    const { deps, recording } = harnessUpdates([
      { ok: true, value: { publishAt: new Date('2026-12-24T21:30:00.000Z') } },
      failure('transient', 'Facebook timed out'),
    ]);

    const result = await syncNativeEdit(
      { slot, edit: { slotAt: '2026-12-24T21:30:00.000Z', title: 'New title' } },
      deps,
    );

    expect(result).toMatchObject({ ok: false, refusal: { status: 502 } });
    expect(nativeAt(slot, 0)).toMatchObject({
      publishAt: '2026-12-24T21:30:00.000Z',
      syncedVersion: 2,
      status: 'scheduled',
    });
    expect(nativeAt(slot, 1)).toMatchObject({ publishAt: PUBLISH_AT, syncedVersion: 1, status: 'scheduled' });
    expect(recording.updates).toHaveLength(2);
    expect(recording.saved).toHaveLength(1);
    expect(recording.saved[0]?.outcomes[0]?.native).toMatchObject({ syncedVersion: 2, status: 'scheduled' });
  });

  it('saves an earlier out-of-sync edit before returning a later refusal', async () => {
    const slot = slotOf({
      outcomes: [
        outcomeOf('facebook', 'acct-fb', { remoteId: '1_2' }),
        outcomeOf('youtube', 'acct-yt', { remoteId: 'vid-1' }),
      ],
    });
    const { deps, recording } = harnessUpdates([
      failure('unsupported', 'Facebook has no way to reschedule a post'),
      failure('transient', 'YouTube timed out'),
    ]);

    const result = await syncNativeEdit({ slot, edit: { slotAt: '2026-12-24T21:30:00.000Z' } }, deps);

    expect(result.ok).toBe(false);
    expect(nativeAt(slot, 0)).toMatchObject({
      status: 'out_of_sync',
      outOfSyncReason: 'Facebook has no way to reschedule a post',
    });
    expect(slot.outcomes[0]?.nextEventAt).toBeUndefined();
    expect(nativeAt(slot, 1)).toMatchObject({ status: 'scheduled', syncedVersion: 1 });
    expect(recording.saved).toHaveLength(1);
    expect(recording.saved[0]?.outcomes[0]?.native?.status).toBe('out_of_sync');
  });


  it('refuses an unusable connection with the network name and saves nothing', async () => {
    const slot = slotOf({ outcomes: [outcomeOf('fanvue', 'acct-fv', { remoteId: 'post-1' })] });
    const { deps, recording } = harness({ update: failure('unauthorized', 'no fanvue token is stored') });

    const result = await syncNativeEdit({ slot, edit: { slotAt: '2026-12-21T09:00:00.000Z' } }, deps);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.status).toBe(409);
      expect(result.refusal.message).toContain('Fanvue');
      expect(result.refusal.message).toContain('no fanvue token is stored');
    }
    expect(recording.saved).toHaveLength(0);
  });

  it('leaves a mixed post alone on the networks that are not native', async () => {
    const slot = slotOf({
      outcomes: [
        outcomeOf('youtube', 'acct-yt', { remoteId: 'vid-1' }),
        outcomeOf('instagram', 'acct-ig', null, { status: 'retrying' }),
      ],
    });
    const { deps, recording } = harness({ update: { ok: true, value: { publishAt: new Date('2026-12-22T10:00:00.000Z') } } });

    const result = await syncNativeEdit({ slot, edit: { slotAt: '2026-12-22T10:00:00.000Z' } }, deps);

    expect(result).toEqual({ ok: true, outOfSync: [] });
    expect(recording.updates).toHaveLength(1);
    expect(recording.updates[0]?.target.network).toBe('youtube');
    expect(slot.outcomes[1]).toEqual(outcomeOf('instagram', 'acct-ig', null, { status: 'retrying' }));
  });

  it('falls back to the alarm when the new time leaves the network window', async () => {
    const slot = slotOf({
      slotAt: '2027-08-01T18:00:00.000Z',
      outcomes: [outcomeOf('facebook', 'acct-fb', { remoteId: '1_2' })],
    });
    const { deps, recording } = harness();

    const result = await syncNativeEdit({ slot, edit: { slotAt: '2027-08-01T18:00:00.000Z' } }, deps);

    expect(result).toEqual({ ok: true, outOfSync: [] });
    expect(recording.updates).toHaveLength(0);
    expect(recording.removes).toEqual([
      { network: 'facebook', userId: 'user-1', accountId: 'acct-fb', remoteId: '1_2', kind: 'video' },
    ]);
    expect(slot.outcomes[0]?.native).toBeUndefined();
    expect(slot.outcomes[0]?.status).toBe('pending');
    expect(slot.outcomes[0]?.nextEventAt).toBe('2027-08-01T18:00:00.000Z');
    expect(recording.saved).toHaveLength(1);
  });

  it('refuses the window fallback when the network will not remove the old item', async () => {
    const slot = slotOf({
      slotAt: '2027-08-01T18:00:00.000Z',
      outcomes: [outcomeOf('facebook', 'acct-fb', { remoteId: '1_2' })],
    });
    const { deps } = harness({ remove: failure('transient', 'Facebook timed out') });

    const result = await syncNativeEdit({ slot, edit: { slotAt: '2027-08-01T18:00:00.000Z' } }, deps);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusal.status).toBe(502);
  });

  it('does nothing when the post has no scheduled item on a network', async () => {
    const slot = slotOf({ outcomes: [outcomeOf('instagram', 'acct-ig', null, { status: 'retrying' })] });
    const { deps, recording } = harness();

    expect(await syncNativeEdit({ slot, edit: { title: 'New title' } }, deps)).toEqual({ ok: true, outOfSync: [] });
    expect(recording.updates).toHaveLength(0);
    expect(recording.saved).toHaveLength(0);
  });
});

describe('assertNotFrozen', () => {
  it('refuses an edit inside the two minutes before the network publishes', async () => {
    const slot = slotOf();
    const frozenAt = new Date('2026-12-20T17:59:00.000Z');
    expect(assertNotFrozen(slot, frozenAt)).toMatchObject({
      status: 409,
      message: 'This post is about to publish on YouTube and can no longer be changed.',
    });
    const { deps, recording } = harness();
    const result = await syncNativeEdit({ slot, edit: { title: 'Too late' } }, { ...deps, clock: () => frozenAt });
    expect(result.ok).toBe(false);
    expect(recording.updates).toHaveLength(0);
    expect(recording.saved).toHaveLength(0);
  });

  it('still allows an edit before the freeze', () => {
    expect(assertNotFrozen(slotOf(), new Date('2026-12-20T17:57:00.000Z'))).toBeNull();
  });
});

describe('cancelNativeForSlot', () => {
  it('removes the item on every native account and clears the state', async () => {
    const slot = slotOf({
      outcomes: [
        outcomeOf('youtube', 'acct-yt', { remoteId: 'vid-1' }),
        outcomeOf('fanvue', 'acct-fv', { remoteId: 'post-1' }),
        outcomeOf('instagram', 'acct-ig', null, { status: 'retrying' }),
      ],
    });
    const { deps, recording } = harness();

    const result = await cancelNativeForSlot({ slot }, deps);

    expect(result).toEqual({ ok: true, removed: ['youtube', 'fanvue'] });
    expect(recording.removes.map((target) => [target.network, target.remoteId])).toEqual([
      ['youtube', 'vid-1'],
      ['fanvue', 'post-1'],
    ]);
    expect(nativeAt(slot, 0).status).toBe('cancelled');
    expect(nativeAt(slot, 1).status).toBe('cancelled');
    expect(slot.outcomes[0]?.nextEventAt).toBeUndefined();
    expect(recording.saved).toHaveLength(1);
  });

  it('treats a missing remote item as removed', async () => {
    const slot = slotOf();
    const { deps } = harness({ remove: failure('not_found', 'YouTube has no such video') });

    expect(await cancelNativeForSlot({ slot }, deps)).toEqual({ ok: true, removed: ['youtube'] });
    expect(nativeAt(slot).status).toBe('cancelled');
  });

  it('refuses the delete while the item may still be live on the network', async () => {
    const slot = slotOf({ outcomes: [outcomeOf('fanvue', 'acct-fv', { remoteId: 'post-1' })] });
    const { deps } = harness({ remove: failure('transient', 'Fanvue timed out') });

    const result = await cancelNativeForSlot({ slot }, deps);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.status).toBe(409);
      expect(result.refusal.code).toBe('NATIVE_CANCEL_FAILED');
      expect(result.refusal.message).toContain('Fanvue');
      expect(result.refusal.message).toContain('Fanvue timed out');
    }
    expect(nativeAt(slot).status).toBe('out_of_sync');
  });

  it('asks the owner to open the network when the network refuses a delete', async () => {
    const slot = slotOf({
      outcomes: [
        outcomeOf('facebook', 'acct-fb', { remoteId: '1_2', remoteUrl: 'https://www.facebook.com/1_2' }),
      ],
    });
    const { deps, recording } = harness({ remove: failure('unsupported', 'Facebook refused the delete') });

    const result = await cancelNativeForSlot({ slot }, deps);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.code).toBe('NATIVE_OPEN_ON_NETWORK');
      expect(result.refusal.message).toContain('Open it on Facebook to remove it there.');
      expect(result.refusal.message).toContain('https://www.facebook.com/1_2');
    }
    expect(nativeAt(slot)).toMatchObject({
      status: 'out_of_sync',
      outOfSyncReason: 'Facebook refused the delete',
      resyncable: false,
    });
    expect(recording.saved).toHaveLength(1);
  });

  it('keeps an account resyncable when the network never refused the delete', async () => {
    const slot = slotOf({ outcomes: [outcomeOf('youtube', 'acct-yt', { remoteId: 'vid-1' })] });
    const { deps } = harness({ remove: failure('transient', 'YouTube timed out') });

    await cancelNativeForSlot({ slot }, deps);

    expect(nativeAt(slot).resyncable).toBeUndefined();
  });

  it('reports every account that could not be cleared', async () => {
    const slot = slotOf({
      outcomes: [
        outcomeOf('youtube', 'acct-yt', { remoteId: 'vid-1' }),
        outcomeOf('fanvue', 'acct-fv', { remoteId: 'post-1' }),
      ],
    });
    const { deps } = harness({ remove: failure('transient', 'the network timed out') });

    const result = await cancelNativeForSlot({ slot }, deps);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.message).toContain('YouTube');
      expect(result.refusal.message).toContain('Fanvue');
    }
  });
});

describe('clearNativeForReupload', () => {
  it('removes the item and queues the account to upload again right away', async () => {
    const slot = slotOf();
    const { deps, recording } = harness();

    const result = await clearNativeForReupload({ slot }, deps);

    expect(result).toEqual({ ok: true, removed: ['youtube'] });
    expect(recording.removes).toHaveLength(1);
    expect(slot.outcomes[0]?.native).toBeUndefined();
    expect(slot.outcomes[0]?.status).toBe('pending');
    expect(slot.outcomes[0]?.nextEventAt).toBe(NOW.toISOString());
  });

  it('refuses the replacement while the old item is still live', async () => {
    const slot = slotOf();
    const { deps } = harness({ remove: failure('transient', 'YouTube timed out') });

    const result = await clearNativeForReupload({ slot }, deps);

    expect(result.ok).toBe(false);
    expect(nativeAt(slot).status).toBe('out_of_sync');
  });
});

describe('resyncNativeAccount', () => {
  it('removes the item and clears the account so the publisher uploads again', async () => {
    const slot = slotOf({ outcomes: [outcomeOf('youtube', 'acct-yt', { remoteId: 'vid-1', status: 'out_of_sync' })] });
    const { deps, recording } = harness();

    const result = await resyncNativeAccount({ slot, provider: 'youtube', accountId: 'acct-yt' }, deps);

    expect(result).toEqual({ ok: true, removed: ['youtube'] });
    expect(recording.removes).toEqual([
      { network: 'youtube', userId: 'user-1', accountId: 'acct-yt', remoteId: 'vid-1', kind: 'video' },
    ]);
    expect(slot.outcomes[0]?.native).toBeUndefined();
    expect(slot.outcomes[0]?.status).toBe('pending');
    expect(slot.outcomes[0]?.nextEventAt).toBe(NOW.toISOString());
    expect(recording.saved).toHaveLength(1);
  });

  it('refuses an account that has nothing scheduled on that network', async () => {
    const slot = slotOf();
    const { deps } = harness();

    const result = await resyncNativeAccount({ slot, provider: 'facebook', accountId: 'acct-fb' }, deps);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.status).toBe(409);
      expect(result.refusal.message).toBe('This account has no post scheduled on Facebook.');
    }
  });

  it('refuses to resync an account whose delete the network already refused', async () => {
    const slot = slotOf({
      outcomes: [
        outcomeOf('facebook', 'acct-fb', {
          remoteId: '1_2',
          status: 'out_of_sync',
          remoteUrl: 'https://www.facebook.com/1_2',
          resyncable: false,
        }),
      ],
    });
    const { deps, recording } = harness();

    const result = await resyncNativeAccount({ slot, provider: 'facebook', accountId: 'acct-fb' }, deps);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.status).toBe(409);
      expect(result.refusal.code).toBe('NATIVE_OPEN_ON_NETWORK');
      expect(result.refusal.message).toContain('https://www.facebook.com/1_2');
    }
    expect(recording.removes).toHaveLength(0);
    expect(nativeAt(slot).status).toBe('out_of_sync');
  });

  it('remembers the refused delete when a resync finds the network will not remove the item', async () => {
    const slot = slotOf({ outcomes: [outcomeOf('youtube', 'acct-yt', { remoteId: 'vid-1', status: 'out_of_sync' })] });
    const { deps, recording } = harness({ remove: failure('unsupported', 'YouTube refused the delete') });

    const result = await resyncNativeAccount({ slot, provider: 'youtube', accountId: 'acct-yt' }, deps);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusal.code).toBe('NATIVE_OPEN_ON_NETWORK');
    expect(nativeAt(slot)).toMatchObject({ status: 'out_of_sync', resyncable: false });
    expect(recording.saved).toHaveLength(1);
  });

  it('refuses a resync once the item is about to publish', async () => {
    const slot = slotOf();
    const { deps, recording } = harness({ clock: new Date('2026-12-20T17:59:30.000Z') });

    const result = await resyncNativeAccount({ slot, provider: 'youtube', accountId: 'acct-yt' }, deps);

    expect(result.ok).toBe(false);
    expect(recording.removes).toHaveLength(0);
  });

  it('keeps the account out of sync when the network will not remove the item', async () => {
    const slot = slotOf({ outcomes: [outcomeOf('youtube', 'acct-yt', { remoteId: 'vid-1', status: 'out_of_sync' })] });
    const { deps } = harness({ remove: failure('transient', 'YouTube timed out') });

    const result = await resyncNativeAccount({ slot, provider: 'youtube', accountId: 'acct-yt' }, deps);

    expect(result.ok).toBe(false);
    expect(nativeAt(slot).status).toBe('out_of_sync');
    expect(slot.outcomes[0]?.nextEventAt).toBeUndefined();
  });
});

describe('cancelNativeAccount', () => {
  it('removes the item and marks the account as disconnected', async () => {
    const slot = slotOf();
    const { deps, recording } = harness();

    const result = await cancelNativeAccount({ slot, provider: 'youtube', accountId: 'acct-yt' }, deps);

    expect(result).toEqual({ ok: true, removed: ['youtube'] });
    expect(recording.removes).toHaveLength(1);
    expect(slot.outcomes[0]).toMatchObject({
      status: 'failed',
      code: 'disconnected',
      requiresUser: true,
    });
    expect(slot.outcomes[0]?.native).toMatchObject({ status: 'cancelled' });
  });

  it('flags the account out of sync when the item stays live', async () => {
    const slot = slotOf();
    const { deps } = harness({ remove: failure('unauthorized', 'the token is gone') });

    const result = await cancelNativeAccount({ slot, provider: 'youtube', accountId: 'acct-yt' }, deps);

    expect(result.ok).toBe(false);
    expect(nativeAt(slot).status).toBe('out_of_sync');
  });

  it('does nothing for an account with no scheduled item', async () => {
    const slot = slotOf({ outcomes: [outcomeOf('instagram', 'acct-ig', null, { status: 'scheduled' })] });
    const { deps, recording } = harness();

    expect(await cancelNativeAccount({ slot, provider: 'youtube', accountId: 'acct-yt' }, deps)).toEqual({
      ok: true,
      removed: [],
    });
    expect(recording.removes).toHaveLength(0);
  });
});

describe('cancelNativeAccount and posts that are already live', () => {
  const AFTER = new Date(Date.parse(PUBLISH_AT) + 60_000);
  const reading = (status: NativeStatus): NativeResult<{ status: NativeStatus; url: string | null }> => ({
    ok: true,
    value: { status, url: null },
  });
  const disconnect = (slot: NativeSyncSlot, deps: NativeSyncDeps) =>
    cancelNativeAccount({ slot, provider: 'youtube', accountId: 'acct-yt' }, deps);

  it.each(['confirmed', 'cancelled'] as const)('never touches an item that is %s', async (status) => {
    const slot = slotOf({ outcomes: [outcomeOf('youtube', 'acct-yt', { remoteId: 'vid-1', status })] });
    const before = structuredClone(slot.outcomes);
    const { deps, recording } = harness();

    expect(await disconnect(slot, deps)).toEqual({ ok: true, removed: [] });
    expect(recording.removes).toHaveLength(0);
    expect(slot.outcomes).toEqual(before);
  });

  it.each([
    ['published before its time', NOW, reading('published')],
    ['published on time but not confirmed yet', AFTER, reading('published')],
    ['due and in an unclear state', AFTER, reading('pending')],
    ['due and unreadable', AFTER, failure('unauthorized', 'the token is gone')],
  ])('keeps an item that is %s', async (_name, clock, read) => {
    const slot = slotOf();
    const before = structuredClone(slot.outcomes);
    const { deps, recording } = harness({ clock, read });

    expect(await disconnect(slot, deps)).toEqual({ ok: true, removed: [] });
    expect(recording.removes).toHaveLength(0);
    expect(slot.outcomes).toEqual(before);
  });

  it.each([
    ['due but still waiting on the network', AFTER, reading('scheduled')],
    ['due and gone from the network', AFTER, failure('not_found', 'no such video')],
    ['still processing before its time', NOW, reading('pending')],
    ['unreadable before its time', NOW, failure('transient', 'YouTube timed out')],
  ])('still removes an item that is %s', async (_name, clock, read) => {
    const { deps, recording } = harness({ clock, read });

    expect(await disconnect(slotOf(), deps)).toEqual({ ok: true, removed: ['youtube'] });
    expect(recording.removes).toHaveLength(1);
  });
});

describe('posts that went live before the slot caught up', () => {
  const target = { provider: 'youtube' as const, accountId: 'acct-yt' };
  const actions = [
    ['cancel', (slot: NativeSyncSlot, deps: NativeSyncDeps) => cancelNativeForSlot({ slot }, deps)],
    ['media change', (slot: NativeSyncSlot, deps: NativeSyncDeps) => clearNativeForReupload({ slot }, deps)],
    ['resync', (slot: NativeSyncSlot, deps: NativeSyncDeps) => resyncNativeAccount({ slot, ...target }, deps)],
  ] as const;

  it.each(actions)('keeps a post the network already published on %s', async (_name, act) => {
    const { deps, recording } = harness({ read: { ok: true, value: { status: 'published', url: null } } });
    const result = await act(slotOf(), deps);
    expect(result).toMatchObject({ ok: false, refusal: { status: 409, code: 'NATIVE_OPEN_ON_NETWORK' } });
    expect(recording.removes).toEqual([]);
  });

  it.each(['confirmed', 'cancelled', 'unknown'] as const)('refuses to resync an item recorded as %s', async (status) => {
    const { deps, recording } = harness();
    const slot = slotOf({ outcomes: [outcomeOf('youtube', 'acct-yt', { status })] });
    expect(await resyncNativeAccount({ slot, ...target }, deps)).toMatchObject({ ok: false, refusal: { status: 409 } });
    expect(recording.removes).toEqual([]);
  });
});

describe('the native sync store seam', () => {
  it('never saves when there was nothing to do', async () => {
    const saveOutcomes = vi.fn();
    const slot = slotOf({ outcomes: [] });
    const deps: NativeSyncDeps = {
      adapter: () => {
        throw new Error('no adapter expected');
      },
      saveOutcomes,
      clock: () => NOW,
    };
    expect(await syncNativeEdit({ slot, edit: { title: 'x' } }, deps)).toEqual({ ok: true, outOfSync: [] });
    expect(await cancelNativeForSlot({ slot }, deps)).toEqual({ ok: true, removed: [] });
    expect(saveOutcomes).not.toHaveBeenCalled();
  });
});
