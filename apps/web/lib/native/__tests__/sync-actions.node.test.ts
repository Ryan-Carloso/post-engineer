import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({})) }));
vi.mock('@/lib/dispatch/dispatch', () => ({ syncSlotDispatch: vi.fn(async () => 'scheduled') }));
vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(() => 'log-id'), error: vi.fn(() => 'log-id'), info: vi.fn(() => 'log-id') },
}));
vi.mock('@/lib/native/sync-store', () => ({
  loadNativeSyncSlot: vi.fn(),
  loadNativeSyncSlotsOfSchedule: vi.fn(),
  loadNativeSyncSlotsOfAccount: vi.fn(),
  loadLiveNativeSlotIds: vi.fn(),
  nativeSyncDeps: vi.fn(),
}));

import {
  cancelNativeOnAccountDisconnect,
  cancelNativeOnSchedule,
  cancelNativeOnSchedules,
  cancelNativeOnSlot,
  clearNativeOnReupload,
  nativeRefusalResponse,
  resyncNativeOnSlot,
  syncNativeOnEdit,
} from '@/lib/native/sync-actions';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { logger } from '@/lib/logger';
import type { NativeSyncDeps, NativeSyncSlot } from '@/lib/native/sync';
import type { NativeAdapter, NativeEdit, NativeTarget } from '@/lib/native/adapter';
import type { NativeNetwork, NativeResult } from '@/lib/native/types';
import {
  loadLiveNativeSlotIds,
  loadNativeSyncSlot,
  loadNativeSyncSlotsOfAccount,
  loadNativeSyncSlotsOfSchedule,
  nativeSyncDeps,
} from '@/lib/native/sync-store';
import type { AccountOutcome } from '@/lib/publisher/types';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const PUBLISH_AT = '2026-12-20T18:00:00.000Z';
const ROUTE = 'PATCH /api/schedule/slots';

interface Recording {
  updates: Array<{ target: NativeTarget; edit: NativeEdit; now: Date }>;
  removes: NativeTarget[];
  saved: string[];
}

function outcomeOf(provider: NativeNetwork, accountId: string, native: boolean): AccountOutcome {
  const outcome: AccountOutcome = {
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
  };
  if (!native) return outcome;
  return {
    ...outcome,
    native: { network: provider, remoteId: `remote-${accountId}`, publishAt: PUBLISH_AT, syncedVersion: 1, status: 'scheduled' },
  };
}

function slotOf(id: string, outcomes: AccountOutcome[] = [outcomeOf('youtube', 'acct-yt', true)]): NativeSyncSlot {
  return {
    id,
    userId: 'user-1',
    slotAt: PUBLISH_AT,
    publishNotBefore: null,
    mediaKind: 'upload',
    title: 'Title',
    description: 'Copy',
    tags: null,
    outcomes,
  };
}

function harness(results: {
  update?: NativeResult<{ publishAt: Date }>;
  remove?: NativeResult<{ removed: true }>;
} = {}): Recording {
  const recording: Recording = { updates: [], removes: [], saved: [] };
  const update = results.update ?? { ok: true, value: { publishAt: new Date(PUBLISH_AT) } };
  const remove = results.remove ?? { ok: true, value: { removed: true } };
  const deps: NativeSyncDeps = {
    adapter: (network: NativeNetwork): NativeAdapter => ({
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
        return { ok: true, value: { status: 'scheduled', url: null } };
      },
    }),
    saveOutcomes: async (slotId) => {
      recording.saved.push(slotId);
    },
    clock: () => NOW,
  };
  vi.mocked(nativeSyncDeps).mockReturnValue(deps);
  return recording;
}

describe('syncNativeOnEdit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('changes the scheduled item and re-arms the alarm', async () => {
    const recording = harness();
    vi.mocked(loadNativeSyncSlot).mockResolvedValue(slotOf('slot-1'));

    const response = await syncNativeOnEdit(ROUTE, 'slot-1', 'user-1', { title: 'New title' });

    expect(response).toBeNull();
    expect(recording.updates).toHaveLength(1);
    expect(recording.updates[0]?.edit).toMatchObject({ title: 'New title', publishAt: new Date(PUBLISH_AT) });
    expect(recording.saved).toEqual(['slot-1']);
    expect(syncSlotDispatch).toHaveBeenCalledWith('slot-1');
  });

  it('saves nothing and answers with the refusal when the network fails', async () => {
    const recording = harness({ update: { ok: false, code: 'transient', message: 'YouTube timed out' } });
    vi.mocked(loadNativeSyncSlot).mockResolvedValue(slotOf('slot-1'));

    const response = await syncNativeOnEdit(ROUTE, 'slot-1', 'user-1', { slotAt: '2026-12-22T10:00:00.000Z' });

    expect(response?.status).toBe(502);
    expect(await response?.json()).toMatchObject({ success: false, code: 'NATIVE_EDIT_REFUSED' });
    expect(recording.saved).toEqual([]);
    expect(syncSlotDispatch).not.toHaveBeenCalled();
  });

  it('does nothing at all for a first-comment-only edit', async () => {
    harness();
    const response = await syncNativeOnEdit(ROUTE, 'slot-1', 'user-1', {});

    expect(response).toBeNull();
    expect(loadNativeSyncSlot).not.toHaveBeenCalled();
  });

  it('does nothing when the slot has no native item', async () => {
    const recording = harness();
    vi.mocked(loadNativeSyncSlot).mockResolvedValue(null);

    expect(await syncNativeOnEdit(ROUTE, 'slot-1', 'user-1', { title: 'x' })).toBeNull();
    expect(recording.updates).toHaveLength(0);
  });
});

describe('cancelNativeOnSlot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('removes the item before the caller deletes the row', async () => {
    const recording = harness();
    vi.mocked(loadNativeSyncSlot).mockResolvedValue(slotOf('slot-1'));

    expect(await cancelNativeOnSlot(ROUTE, 'slot-1', 'user-1')).toBeNull();
    expect(recording.removes).toHaveLength(1);
    expect(syncSlotDispatch).toHaveBeenCalledWith('slot-1');
  });

  it('refuses with the network name when the item stays live', async () => {
    harness({ remove: { ok: false, code: 'transient', message: 'YouTube timed out' } });
    vi.mocked(loadNativeSyncSlot).mockResolvedValue(slotOf('slot-1'));

    const response = await cancelNativeOnSlot(ROUTE, 'slot-1', 'user-1');

    expect(response?.status).toBe(409);
    const body = (await response?.json()) as { error: string; code: string };
    expect(body.code).toBe('NATIVE_CANCEL_FAILED');
    expect(body.error).toContain('YouTube');
  });
});

describe('cancelNativeOnSchedule', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('cancels every slot of the schedule', async () => {
    const recording = harness();
    vi.mocked(loadNativeSyncSlotsOfSchedule).mockResolvedValue([slotOf('slot-1'), slotOf('slot-2')]);

    expect(await cancelNativeOnSchedule(ROUTE, 's1', 'user-1')).toBeNull();
    expect(recording.removes).toHaveLength(2);
    expect(syncSlotDispatch).toHaveBeenCalledWith('slot-1');
    expect(syncSlotDispatch).toHaveBeenCalledWith('slot-2');
  });

  it('stops at the first slot it cannot clear', async () => {
    harness({ remove: { ok: false, code: 'transient', message: 'Fanvue timed out' } });
    vi.mocked(loadNativeSyncSlotsOfSchedule).mockResolvedValue([slotOf('slot-1'), slotOf('slot-2')]);

    const response = await cancelNativeOnSchedule(ROUTE, 's1', 'user-1');

    expect(response?.status).toBe(409);
    expect(syncSlotDispatch).not.toHaveBeenCalled();
  });

});

describe('cancelNativeOnSchedules', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadNativeSyncSlot).mockImplementation(async (_client, slotId) => slotOf(slotId));
  });

  it('clears every item still on a network and re-reads each slot right before its cancel', async () => {
    const recording = harness();
    vi.mocked(loadLiveNativeSlotIds).mockResolvedValue(['slot-1', 'slot-2']);

    expect(await cancelNativeOnSchedules(ROUTE, ['s1', 's2', 's3'], 'user-1')).toBeNull();
    expect(loadLiveNativeSlotIds).toHaveBeenCalledWith(expect.anything(), ['s1', 's2', 's3'], 'user-1');
    expect(vi.mocked(loadNativeSyncSlot).mock.calls.map((call) => call.slice(1))).toEqual([
      ['slot-1', 'user-1'],
      ['slot-2', 'user-1'],
    ]);
    expect(recording.removes).toHaveLength(2);
    expect(recording.saved).toEqual(['slot-1', 'slot-2']);
    expect(syncSlotDispatch).toHaveBeenCalledWith('slot-1');
    expect(syncSlotDispatch).toHaveBeenCalledWith('slot-2');
  });

  it('stops at the first slot it cannot clear and answers with the refusal', async () => {
    const recording = harness({ remove: { ok: false, code: 'transient', message: 'Fanvue timed out' } });
    vi.mocked(loadLiveNativeSlotIds).mockResolvedValue(['slot-1', 'slot-2']);

    const response = await cancelNativeOnSchedules(ROUTE, ['s1', 's2'], 'user-1');

    expect(response?.status).toBe(409);
    expect(recording.removes).toHaveLength(1);
    expect(syncSlotDispatch).not.toHaveBeenCalled();
  });

  it('reads no slot when nothing of the persona is on a network', async () => {
    harness();
    vi.mocked(loadLiveNativeSlotIds).mockResolvedValue([]);

    expect(await cancelNativeOnSchedules(ROUTE, ['s1'], 'user-1')).toBeNull();
    expect(loadNativeSyncSlot).not.toHaveBeenCalled();
  });
});

describe('clearNativeOnReupload', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('removes the item and queues the upload again', async () => {
    const recording = harness();
    vi.mocked(loadNativeSyncSlot).mockResolvedValue(slotOf('slot-1'));

    expect(await clearNativeOnReupload(ROUTE, 'slot-1', 'user-1')).toBeNull();
    expect(recording.removes).toHaveLength(1);
    expect(recording.saved).toEqual(['slot-1']);
    expect(syncSlotDispatch).toHaveBeenCalledWith('slot-1');
  });
});

describe('resyncNativeOnSlot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('removes the item, clears the account and re-arms the upload', async () => {
    const recording = harness();
    vi.mocked(loadNativeSyncSlot).mockResolvedValue(
      slotOf('slot-1', [outcomeOf('youtube', 'acct-yt', true)]),
    );

    const response = await resyncNativeOnSlot(ROUTE, 'slot-1', 'user-1', { provider: 'youtube', accountId: 'acct-yt' });

    expect(response).toBeNull();
    expect(recording.removes).toEqual([
      { network: 'youtube', userId: 'user-1', accountId: 'acct-yt', remoteId: 'remote-acct-yt', kind: 'video' },
    ]);
    expect(recording.saved).toEqual(['slot-1']);
    expect(syncSlotDispatch).toHaveBeenCalledWith('slot-1');
  });

  it('answers 409 with the item link when the network already refused the delete', async () => {
    const recording = harness();
    const refused: AccountOutcome = {
      ...outcomeOf('facebook', 'acct-fb', true),
      native: {
        network: 'facebook',
        remoteId: '1_2',
        publishAt: PUBLISH_AT,
        syncedVersion: 1,
        status: 'out_of_sync',
        outOfSyncReason: 'Facebook refused the delete',
        remoteUrl: 'https://www.facebook.com/1_2',
        resyncable: false,
      },
    };
    vi.mocked(loadNativeSyncSlot).mockResolvedValue(slotOf('slot-1', [refused]));

    const response = await resyncNativeOnSlot(ROUTE, 'slot-1', 'user-1', { provider: 'facebook', accountId: 'acct-fb' });

    expect(response?.status).toBe(409);
    expect(await response?.json()).toMatchObject({ success: false, code: 'NATIVE_OPEN_ON_NETWORK' });
    expect(recording.removes).toHaveLength(0);
    expect(recording.saved).toEqual([]);
    expect(syncSlotDispatch).not.toHaveBeenCalled();
  });

  it('answers 404 when the slot is gone', async () => {
    harness();
    vi.mocked(loadNativeSyncSlot).mockResolvedValue(null);

    const response = await resyncNativeOnSlot(ROUTE, 'slot-1', 'user-1', { provider: 'youtube', accountId: 'acct-yt' });

    expect(response?.status).toBe(404);
  });
});

describe('cancelNativeOnAccountDisconnect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('removes the item on every slot that has one for the account', async () => {
    const recording = harness();
    vi.mocked(loadNativeSyncSlotsOfAccount).mockResolvedValue([slotOf('slot-1'), slotOf('slot-2')]);

    const result = await cancelNativeOnAccountDisconnect('DELETE /api/account', 'user-1', 'youtube', 'acct-yt');

    expect(result).toEqual({ refusal: null, stillScheduled: [] });
    expect(recording.removes).toHaveLength(2);
    expect(syncSlotDispatch).toHaveBeenCalledWith('slot-1');
    expect(syncSlotDispatch).toHaveBeenCalledWith('slot-2');
  });

  it.each(['transient', 'rejected', 'window'] as const)('keeps the account connected and names the posts after a %s refusal', async (code) => {
    const recording = harness({ remove: { ok: false, code, message: 'try later' } });
    vi.mocked(loadNativeSyncSlotsOfAccount).mockResolvedValue([slotOf('slot-1'), slotOf('slot-2')]);

    const { refusal, stillScheduled } = await cancelNativeOnAccountDisconnect('DELETE /api/account', 'user-1', 'youtube', 'acct-yt');

    expect(recording.removes).toHaveLength(2);
    expect(stillScheduled).toEqual(['slot-1', 'slot-2']);
    expect(refusal?.status).toBe(409);
    expect(await refusal?.json()).toMatchObject({
      success: false,
      code: 'NATIVE_POSTS_REMAIN',
      error: 'YouTube did not cancel 2 of the scheduled posts, so the account stays connected. Try again, or delete them on YouTube first.',
      stillScheduled: ['slot-1', 'slot-2'],
    });
  });

  it.each(['unauthorized', 'unsupported'] as const)('lets the account go and names the posts after an %s refusal, which a new try cannot change', async (code) => {
    harness({ remove: { ok: false, code, message: 'the token is gone' } });
    vi.mocked(loadNativeSyncSlotsOfAccount).mockResolvedValue([slotOf('slot-1'), slotOf('slot-2')]);

    const result = await cancelNativeOnAccountDisconnect('DELETE /api/account', 'user-1', 'youtube', 'acct-yt');

    expect(result).toEqual({ refusal: null, stillScheduled: ['slot-1', 'slot-2'] });
    expect(logger.warn).toHaveBeenCalledWith(
      '[native] a scheduled item stayed on the network when the account was to be disconnected',
      expect.objectContaining({ slotId: 'slot-1', provider: 'youtube', account_id: 'acct-yt' }),
    );
    expect(syncSlotDispatch).not.toHaveBeenCalled();
  });
});

describe('nativeRefusalResponse', () => {
  it('carries the refusal status, message and code', async () => {
    const response = nativeRefusalResponse(ROUTE, {
      status: 409,
      code: 'NATIVE_FROZEN',
      message: 'This post is about to publish on YouTube and can no longer be changed.',
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      success: false,
      code: 'NATIVE_FROZEN',
      error: 'This post is about to publish on YouTube and can no longer be changed.',
    });
  });
});
