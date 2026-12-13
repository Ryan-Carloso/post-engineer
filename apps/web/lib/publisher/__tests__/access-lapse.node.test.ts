import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), generateLogId: () => 'log-1' } }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/native/adapter', () => ({ getNativeAdapter: vi.fn() }));

import type { SupabaseClient } from '@supabase/supabase-js';
import { getNativeAdapter } from '@/lib/native/adapter';
import type { NativeAdapter, NativeTarget } from '@/lib/native/adapter';
import { createSlotClaimStore } from '@/lib/publisher/claim-store';
import { createNativePublisherDeps } from '@/lib/publisher/native-wiring';
import { answerFiredSlot, type RunOneDeps } from '@/lib/publisher/run-one';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import type { AccountOutcome } from '@/lib/publisher/types';
import { SLOT_ID, UPLOAD_ID, USER_ID, makeStore } from './helpers';

const SLOT_AT = '2031-05-06T12:15:00.000Z';
const ACCESS_CHECK_AT = '2031-05-06T12:00:00.000Z';
const NOW = new Date(ACCESS_CHECK_AT);
const VERSION = 4;

type ClaimStatus = 'ready' | 'publishing';

function scheduledOutcome(): Record<string, unknown> {
  return {
    provider: 'youtube',
    accountId: 'yt-1',
    video: 'clip.mp4',
    status: 'scheduled',
    attempts: 0,
    code: null,
    requiresUser: false,
    notice: null,
    error: null,
    retryAt: null,
    native: { network: 'youtube', remoteId: 'vid-1', publishAt: SLOT_AT, syncedVersion: 1, status: 'scheduled' },
    nextEventAt: ACCESS_CHECK_AT,
  };
}

function claimAnswer(status: ClaimStatus): Record<string, unknown> {
  return {
    outcome: 'access_lapsed',
    slot: {
      id: SLOT_ID,
      user_id: USER_ID,
      schedule_id: 'schedule-1',
      title: 'Porto in one minute',
      description: 'A short guide to Porto',
      slot_at: SLOT_AT,
      status,
      media_kind: 'upload',
      media_ref: UPLOAD_ID,
      publish_outcomes: [scheduledOutcome()],
      publish_attempts: 0,
      publish_not_before: null,
      resumed: status === 'publishing',
      schedules: {
        id: 'schedule-1',
        user_id: USER_ID,
        persona_id: 'persona-1',
        providers: ['youtube'],
        youtube_account_ids: ['yt-1'],
      },
    },
  };
}

function adapterOf(remove: NativeAdapter['remove']): NativeAdapter {
  return {
    network: 'youtube',
    canDeleteRemote: true,
    remoteUrl: (target) => 'https://www.youtube.com/watch?v=' + target.remoteId,
    update: async () => ({ ok: true, value: { publishAt: new Date(SLOT_AT) } }),
    remove,
    read: async () => ({ ok: true, value: { status: 'scheduled', url: null } }),
  };
}

interface FakeDatabase {
  client: SupabaseClient;
  rpc: ReturnType<typeof vi.fn>;
}

function fakeDatabase(status: ClaimStatus): FakeDatabase {
  const rpc = vi.fn(async (name: string) => {
    if (name === 'claim_publish_slot') return { data: claimAnswer(status), error: null };
    if (name === 'expire_inactive_slot') {
      return { data: { id: SLOT_ID, user_id: USER_ID, media_kind: 'upload', media_ref: UPLOAD_ID }, error: null };
    }
    return { data: null, error: { message: `unexpected rpc ${name}` } };
  });
  return { rpc, client: { rpc } as unknown as SupabaseClient };
}

function build(status: ClaimStatus, remove: NativeAdapter['remove']) {
  const database = fakeDatabase(status);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(database.client);
  const removed: NativeTarget[] = [];
  vi.mocked(getNativeAdapter).mockReturnValue(
    adapterOf(async (target, signal) => {
      removed.push(target);
      return remove(target, signal);
    }),
  );
  const store = makeStore();
  const syncDispatch = vi.fn(async () => 'ok');
  const deps: RunOneDeps = {
    claims: createSlotClaimStore(database.client),
    store,
    native: createNativePublisherDeps(() => NOW, store),
    publishSlot: vi.fn(async () => true),
    failSlot: vi.fn(async () => undefined),
    clock: () => NOW,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    leaseSeconds: 360,
    syncDispatch,
  };
  return { deps, database, removed, store, syncDispatch };
}

function storedOutcomes(store: ReturnType<typeof makeStore>): AccountOutcome[] {
  const update = [...store.updates].reverse().find((fields) => fields.publish_outcomes !== undefined);
  return (update?.publish_outcomes ?? []) as AccountOutcome[];
}

function argumentsOf(rpc: ReturnType<typeof vi.fn>, name: string): Record<string, unknown> {
  const call = rpc.mock.calls.find(([called]) => called === name);
  if (call === undefined) throw new Error(`the ${name} rpc was never called`);
  return call[1] as Record<string, unknown>;
}

const REMOVED = async (): Promise<{ ok: true; value: { removed: true } }> => ({ ok: true, value: { removed: true } });

describe('the fired access check of a native slot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('claims nothing and deletes the scheduled item 15 minutes before slot_at when access lapsed', async () => {
    const h = build('ready', REMOVED);

    const answer = await answerFiredSlot(h.deps, SLOT_ID, VERSION);

    expect(answer).toEqual({ status: 200, outcome: 'access_lapsed' });
    expect(h.deps.publishSlot).not.toHaveBeenCalled();
    expect(argumentsOf(h.database.rpc, 'claim_publish_slot')).toEqual({
      p_slot_id: SLOT_ID,
      p_version: VERSION,
      p_now: NOW.toISOString(),
      p_lease: '360 seconds',
    });
    expect(h.removed).toEqual([
      { network: 'youtube', userId: USER_ID, accountId: 'yt-1', remoteId: 'vid-1', kind: 'video' },
    ]);
  });

  it('expires the slot and holds its media for the removal window once the item is gone', async () => {
    const h = build('ready', REMOVED);

    await answerFiredSlot(h.deps, SLOT_ID, VERSION);

    expect(argumentsOf(h.database.rpc, 'expire_inactive_slot')).toEqual({ p_slot_id: SLOT_ID, p_now: NOW.toISOString() });
    expect(h.store.retainSlotMedia).toHaveBeenCalledWith(SLOT_ID, NOW);
    expect(h.store.removeStorageObject).not.toHaveBeenCalled();
    expect(storedOutcomes(h.store)[0]).toMatchObject({ status: 'failed', code: 'access_lapsed', requiresUser: true });
    expect(storedOutcomes(h.store)[0]?.native?.status).toBe('cancelled');
    expect(h.syncDispatch).toHaveBeenCalledWith(SLOT_ID);
  });

  it('cleans up a slot that was already publishing when the access ended', async () => {
    const h = build('publishing', REMOVED);

    const answer = await answerFiredSlot(h.deps, SLOT_ID, VERSION);

    expect(answer).toEqual({ status: 200, outcome: 'access_lapsed' });
    expect(h.removed).toHaveLength(1);
    expect(argumentsOf(h.database.rpc, 'expire_inactive_slot')).toEqual({ p_slot_id: SLOT_ID, p_now: NOW.toISOString() });
    expect(storedOutcomes(h.store)[0]).toMatchObject({ status: 'failed', code: 'access_lapsed' });
  });

  it('keeps the item, the slot and the alarm while the network answers transiently', async () => {
    const h = build('ready', async () => ({ ok: false, code: 'transient', message: 'YouTube is down' }));

    const answer = await answerFiredSlot(h.deps, SLOT_ID, VERSION);

    expect(answer).toEqual({ status: 200, outcome: 'access_lapsed' });
    expect(h.database.rpc.mock.calls.map(([name]) => name)).not.toContain('expire_inactive_slot');
    expect(h.store.retainSlotMedia).not.toHaveBeenCalled();
    const outcome = storedOutcomes(h.store)[0];
    expect(outcome?.status).toBe('scheduled');
    expect(outcome?.nextEventAt).toBe(new Date(NOW.getTime() + 30_000).toISOString());
  });

  it('expires the slot and keeps the item link when the network refuses to delete it', async () => {
    const h = build('ready', async () => ({
      ok: false,
      code: 'unsupported',
      message: 'YouTube will not delete a video that is already scheduled',
    }));

    await answerFiredSlot(h.deps, SLOT_ID, VERSION);

    expect(argumentsOf(h.database.rpc, 'expire_inactive_slot')).toEqual({ p_slot_id: SLOT_ID, p_now: NOW.toISOString() });
    const outcome = storedOutcomes(h.store)[0];
    expect(outcome).toMatchObject({ status: 'failed', code: 'access_lapsed', requiresUser: true });
    expect(outcome?.native?.status).toBe('out_of_sync');
    expect(outcome?.native?.remoteUrl).toBe('https://www.youtube.com/watch?v=vid-1');
    expect(outcome?.notice).toContain('could not be removed from YouTube');
  });
});

describe('the claim answer of a lapsed owner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('carries the slot so the handler can reach the scheduled items', async () => {
    const database = fakeDatabase('ready');
    const claims = createSlotClaimStore(database.client);

    const claim = await claims.claimSlotById(SLOT_ID, VERSION, NOW, 360);

    if (claim.outcome !== 'access_lapsed') throw new Error(`expected an access lapse, got ${claim.outcome}`);
    expect(claim.slot.id).toBe(SLOT_ID);
    expect(claim.slot.userId).toBe(USER_ID);
    expect(claim.slot.mediaKind).toBe('upload');
    expect(claim.slot.slotAt).toBe(SLOT_AT);
    expect(claim.slot.outcomes[0]?.native).toMatchObject({ remoteId: 'vid-1', status: 'scheduled' });
  });

  it('refuses a lapse answer without the slot instead of leaving the item on the network', async () => {
    const rpc = vi.fn(async (name: string) =>
      name === 'claim_publish_slot' ? { data: { outcome: 'access_lapsed' }, error: null } : { data: null, error: null },
    );
    const claims = createSlotClaimStore({ rpc } as unknown as SupabaseClient);

    await expect(claims.claimSlotById(SLOT_ID, VERSION, NOW, 360)).rejects.toThrow('without an id');
  });
});
