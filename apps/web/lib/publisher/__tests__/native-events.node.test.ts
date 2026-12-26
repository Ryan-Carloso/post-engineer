import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import type { NativeAdapter, NativeTarget } from '@/lib/native/adapter';
import { ATTEMPT_LEASE_SECONDS } from '@/lib/publisher/constants';
import { blankOutcome } from '@/lib/publisher/outcomes';
import type { NativePublisherDeps } from '@/lib/publisher/native-deps';
import { publishSlot, type PublishSlotDeps } from '@/lib/publisher/publish-slot';
import type { AccountOutcome, PublishSlot } from '@/lib/publisher/types';
import type { PublishFn } from '@/lib/publisher/publish-accounts';
import type { PublisherStore } from '@/lib/publisher/store-types';
import { SLOT_ID, UPLOAD_ID, USER_ID, makeSlot, makeStore } from './helpers';

const VIDEO = `${UPLOAD_ID}.mp4`;
const SLOT_AT = '2026-11-27T18:00:00.000Z';
const ACCESS_CHECK_AT = '2026-11-27T17:45:00.000Z';
const CONFIRM_AT = '2026-11-27T18:05:00.000Z';
const ACCESS_CHECK_FIRE = new Date('2026-11-27T17:50:00.000Z');
const CONFIRM_FIRE = new Date('2026-11-27T18:06:00.000Z');

function scheduled(overrides: Partial<AccountOutcome> = {}): AccountOutcome {
  return {
    ...blankOutcome('youtube', 'yt-1', VIDEO, 1),
    status: 'scheduled',
    native: { network: 'youtube', remoteId: 'vid-1', publishAt: SLOT_AT, syncedVersion: 1, status: 'scheduled' },
    nextEventAt: ACCESS_CHECK_AT,
    ...overrides,
  };
}

function slotWith(outcomes: AccountOutcome[]): PublishSlot {
  return makeSlot({ slotAt: SLOT_AT, outcomes, mediaKind: 'upload', mediaRef: UPLOAD_ID });
}

interface AdapterSpy {
  adapter: NativeAdapter;
  removed: NativeTarget[];
  read: NativeTarget[];
}

function adapter(overrides: Partial<NativeAdapter> = {}): AdapterSpy {
  const removed: NativeTarget[] = [];
  const read: NativeTarget[] = [];
  const base: NativeAdapter = {
    network: 'youtube',
    canDeleteRemote: true,
    remoteUrl: (target) => 'https://www.youtube.com/watch?v=' + target.remoteId,
    update: async () => ({ ok: true, value: { publishAt: new Date(SLOT_AT) } }),
    remove: async (target) => {
      removed.push(target);
      return { ok: true, value: { removed: true } };
    },
    read: async (target) => {
      read.push(target);
      return { ok: true, value: { status: 'published', url: 'https://www.youtube.com/watch?v=vid-1' } };
    },
  };
  return { adapter: { ...base, ...overrides }, removed, read };
}

function build(input: {
  now: Date;
  outcomes: AccountOutcome[];
  adapter?: AdapterSpy;
  accessUntil?: Date | null;
  store?: Partial<PublisherStore>;
}) {
  const store = makeStore(input.store);
  const nativeAdapter = (input.adapter ?? adapter()).adapter;
  const expireSlot = vi.fn(async () => undefined);
  const native: NativePublisherDeps = {
    adapter: () => nativeAdapter,
    accessUntil: async () => (input.accessUntil === undefined ? new Date('2027-01-01T00:00:00.000Z') : input.accessUntil),
    expireSlot,
  };
  const publish = vi.fn<PublishFn>(async () => ({ ok: true, response: { success: true, results: [] } }));
  const deps: PublishSlotDeps = {
    store,
    publish,
    clock: () => input.now,
    track: vi.fn(),
    discord: vi.fn(async () => true),
    mailFailed: vi.fn(async () => undefined),
    mailPartial: vi.fn(async () => undefined),
    mailThumbnail: vi.fn(async () => undefined),
    mailRetrying: vi.fn(async () => undefined),
    newLogId: () => 'log-1',
    leaseSeconds: ATTEMPT_LEASE_SECONDS,
    native,
  };
  const slot = slotWith(input.outcomes);
  return { deps, store, slot, publish, expireSlot };
}

function lastOutcomes(store: ReturnType<typeof makeStore>): AccountOutcome[] {
  const update = [...store.updates].reverse().find((fields) => fields.publish_outcomes !== undefined);
  return (update?.publish_outcomes ?? []) as AccountOutcome[];
}

async function confirmThrice(spy: AdapterSpy, outcome: AccountOutcome): Promise<AccountOutcome | undefined> {
  let current = outcome;
  for (const at of ['2026-11-27T18:06:00.000Z', '2026-11-27T18:11:00.000Z', '2026-11-27T18:26:00.000Z']) {
    const run = build({ now: new Date(at), outcomes: [current], adapter: spy });
    await publishSlot(run.deps, run.slot);
    const next = lastOutcomes(run.store)[0];
    if (next === undefined) return undefined;
    current = next;
  }
  return current;
}

describe('the access check before a native publish', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('only moves the next event to the confirm time while access holds', async () => {
    const spy = adapter();
    const { deps, store, slot, publish, expireSlot } = build({
      now: ACCESS_CHECK_FIRE,
      outcomes: [scheduled()],
      adapter: spy,
    });

    const published = await publishSlot(deps, slot);

    expect(published).toBe(false);
    expect(spy.removed).toEqual([]);
    expect(expireSlot).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(lastOutcomes(store)[0]?.nextEventAt).toBe(CONFIRM_AT);
    expect(store.updates.at(-1)).toMatchObject({ status: 'publishing' });
  });

  it('removes the scheduled item and expires the slot once access lapsed', async () => {
    const spy = adapter();
    const { deps, store, slot, expireSlot } = build({
      now: ACCESS_CHECK_FIRE,
      outcomes: [scheduled()],
      accessUntil: new Date('2026-11-27T17:00:00.000Z'),
      adapter: spy,
    });

    await publishSlot(deps, slot);

    expect(spy.removed).toEqual([{
      network: 'youtube',
      userId: USER_ID,
      accountId: 'yt-1',
      remoteId: 'vid-1',
      kind: 'video',
    }]);
    expect(expireSlot).toHaveBeenCalledWith(SLOT_ID);
    const outcome = lastOutcomes(store)[0];
    expect(outcome).toMatchObject({ status: 'failed', code: 'access_lapsed', requiresUser: true });
    expect(outcome?.notice).toContain('removed from YouTube');
    expect(outcome?.native?.status).toBe('cancelled');
    expect(store.updates.some((fields) => fields.status === 'failed')).toBe(false);
  });

  it('keeps the item and retries the removal when the network fails transiently', async () => {
    const native = adapter({
      remove: vi.fn<NativeAdapter['remove']>(async () => ({ ok: false, code: 'transient', message: 'network down' })),
    });
    const { deps, store, slot, expireSlot } = build({
      now: ACCESS_CHECK_FIRE,
      outcomes: [scheduled()],
      adapter: native,
      accessUntil: new Date('2026-11-27T17:00:00.000Z'),
    });

    await publishSlot(deps, slot);

    expect(expireSlot).not.toHaveBeenCalled();
    const outcome = lastOutcomes(store)[0];
    expect(outcome?.native?.status).toBe('scheduled');
    expect(outcome?.nextEventAt).toBe(new Date(ACCESS_CHECK_FIRE.getTime() + 30_000).toISOString());
  });

  it('ends the retry chain and tells the owner to delete the item on the network', async () => {
    const native = adapter({
      remove: vi.fn<NativeAdapter['remove']>(async () => ({ ok: false, code: 'transient', message: 'network down' })),
    });
    const { deps, store, slot, expireSlot } = build({
      now: ACCESS_CHECK_FIRE,
      outcomes: [scheduled({ attempts: 3 })],
      adapter: native,
      accessUntil: new Date('2026-11-27T17:00:00.000Z'),
    });

    await publishSlot(deps, slot);

    expect(expireSlot).toHaveBeenCalledWith(SLOT_ID);
    const outcome = lastOutcomes(store)[0];
    expect(outcome?.native?.status).toBe('out_of_sync');
    expect(outcome?.native?.remoteUrl).toBe('https://www.youtube.com/watch?v=vid-1');
    expect(outcome?.notice).toContain('could not be removed from YouTube');
  });
});

describe('the confirm check after a native publish', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('marks the post published with its public URL once the network shows it', async () => {
    const spy = adapter();
    const { deps, store, slot } = build({
      now: CONFIRM_FIRE,
      outcomes: [scheduled({ nextEventAt: CONFIRM_AT })],
      adapter: spy,
    });

    const published = await publishSlot(deps, slot);

    expect(published).toBe(true);
    expect(spy.read).toHaveLength(1);
    const outcome = lastOutcomes(store)[0];
    expect(outcome).toMatchObject({ status: 'published', videoUrl: 'https://www.youtube.com/watch?v=vid-1' });
    expect(outcome?.native?.status).toBe('confirmed');
    expect(outcome?.nextEventAt).toBeUndefined();
    expect(store.updates.at(-1)).toMatchObject({ status: 'published' });
  });

  it('checks three times, then marks the account unknown with a link to the network', async () => {
    const pending = adapter({
      read: vi.fn<NativeAdapter['read']>(async () => ({ ok: true, value: { status: 'scheduled', url: null } })),
    });
    const first = build({ now: CONFIRM_FIRE, outcomes: [scheduled({ nextEventAt: CONFIRM_AT })], adapter: pending });
    await publishSlot(first.deps, first.slot);
    const afterFirst = lastOutcomes(first.store)[0];
    expect(afterFirst).toMatchObject({ status: 'scheduled', native: { checks: 1 } });
    expect(afterFirst?.nextEventAt).toBe(new Date('2026-11-27T18:10:00.000Z').toISOString());

    const second = build({
      now: new Date('2026-11-27T18:11:00.000Z'),
      outcomes: afterFirst === undefined ? [] : [afterFirst],
      adapter: pending,
    });
    await publishSlot(second.deps, second.slot);
    const afterSecond = lastOutcomes(second.store)[0];
    expect(afterSecond).toMatchObject({ native: { checks: 2 } });

    const third = build({
      now: new Date('2026-11-27T18:26:00.000Z'),
      outcomes: afterSecond === undefined ? [] : [afterSecond],
      adapter: pending,
    });
    await publishSlot(third.deps, third.slot);

    const outcome = lastOutcomes(third.store)[0];
    expect(outcome).toMatchObject({ status: 'failed', code: 'publish_unknown', requiresUser: true });
    expect(outcome?.native?.status).toBe('unknown');
    expect(outcome?.notice).toBe(
      'YouTube did not tell us whether it published this post. Check YouTube before posting it again: ' +
        'this slot will not publish it a second time.',
    );
    expect(outcome?.detail).toBe('native confirm still scheduled after 3 checks');
    expect(outcome?.error).toBeNull();
    expect(third.store.updates.at(-1)).toMatchObject({ status: 'failed' });
  });

  it('classifies a dead-token confirm read as reconnect-required, never as opaque unknown', async () => {
    const dead = adapter({
      network: 'facebook',
      read: vi.fn<NativeAdapter['read']>(async () => ({
        ok: false,
        code: 'unauthorized',
        message: 'Meta rejected the page token Bearer secret-token-value',
      })),
    });
    const outcome = await confirmThrice(
      dead,
      scheduled({
        provider: 'facebook',
        accountId: 'fb-1',
        native: { network: 'facebook', remoteId: 'post-1', publishAt: SLOT_AT, syncedVersion: 1, status: 'scheduled' },
        nextEventAt: CONFIRM_AT,
      }),
    );

    expect(outcome).toMatchObject({ status: 'failed', code: 'token_expired', requiresUser: true });
    expect(outcome?.native).toMatchObject({ status: 'unknown', checks: 3, confirmFailureCode: 'unauthorized' });
    expect(outcome?.notice).toBe(
      'Facebook may already have published this post, but we could not confirm it because the account ' +
        'connection is no longer valid. Reconnect Facebook, then check Facebook before posting it again: ' +
        'this slot will not publish it a second time.',
    );
    expect(outcome?.detail).toBe('native confirm unauthorized after 3 checks: Meta rejected the page token Bearer [redacted]');
    expect(outcome?.error).toBe('Meta rejected the page token Bearer [redacted]');
    expect(JSON.stringify(outcome)).not.toContain('secret-token-value');
  });

  it('keeps a transient confirm failure as publish_unknown with the adapter code and scrubbed detail', async () => {
    const flaky = adapter({
      read: vi.fn<NativeAdapter['read']>(async () => ({
        ok: false,
        code: 'transient',
        message: 'network down Bearer secret-token-value',
      })),
    });
    const outcome = await confirmThrice(flaky, scheduled({ nextEventAt: CONFIRM_AT }));

    expect(outcome).toMatchObject({ status: 'failed', code: 'publish_unknown', requiresUser: true });
    expect(outcome?.native).toMatchObject({ status: 'unknown', checks: 3, confirmFailureCode: 'transient' });
    expect(outcome?.notice).toBe(
      'YouTube did not tell us whether it published this post. Check YouTube before posting it again: ' +
        'this slot will not publish it a second time.',
    );
    expect(outcome?.detail).toBe('native confirm transient after 3 checks: network down Bearer [redacted]');
    expect(outcome?.error).toBe('network down Bearer [redacted]');
    expect(JSON.stringify(outcome)).not.toContain('secret-token-value');
  });

  it('an unauthorized confirm read stays reconnect-required even when a later check fails transiently', async () => {
    const codes = ['unauthorized', 'unauthorized', 'transient'] as const;
    let call = 0;
    const mixed = adapter({
      read: vi.fn<NativeAdapter['read']>(async () => {
        const code = codes[call] ?? 'transient';
        call += 1;
        return { ok: false, code, message: code === 'unauthorized' ? 'token revoked' : 'network down' };
      }),
    });
    const outcome = await confirmThrice(mixed, scheduled({ nextEventAt: CONFIRM_AT }));

    expect(outcome).toMatchObject({ status: 'failed', code: 'token_expired', requiresUser: true });
    expect(outcome?.native).toMatchObject({ status: 'unknown', checks: 3, confirmFailureCode: 'unauthorized' });
    expect(outcome?.detail).toBe('native confirm unauthorized after 3 checks: token revoked');
  });

  it('a confirm read that recovers after an unauthorized failure still marks the post published', async () => {
    let call = 0;
    const recovering = adapter({
      read: vi.fn<NativeAdapter['read']>(async () => {
        call += 1;
        if (call === 1) return { ok: false, code: 'unauthorized', message: 'token revoked' };
        return { ok: true, value: { status: 'published', url: 'https://www.youtube.com/watch?v=vid-1' } };
      }),
    });
    const first = build({ now: CONFIRM_FIRE, outcomes: [scheduled({ nextEventAt: CONFIRM_AT })], adapter: recovering });
    await publishSlot(first.deps, first.slot);
    const afterFirst = lastOutcomes(first.store)[0];
    expect(afterFirst).toMatchObject({ status: 'scheduled', native: { checks: 1, confirmFailureCode: 'unauthorized' } });

    const second = build({
      now: new Date('2026-11-27T18:11:00.000Z'),
      outcomes: afterFirst === undefined ? [] : [afterFirst],
      adapter: recovering,
    });
    await publishSlot(second.deps, second.slot);

    const outcome = lastOutcomes(second.store)[0];
    expect(outcome).toMatchObject({ status: 'published', videoUrl: 'https://www.youtube.com/watch?v=vid-1' });
    expect(outcome?.native?.status).toBe('confirmed');
    expect(outcome?.native?.confirmFailureCode).toBeUndefined();
    expect(outcome?.detail).toBeUndefined();
  });

  it('a successful confirm read after an unauthorized failure clears the reconnect classification', async () => {
    let call = 0;
    const recovering = adapter({
      read: vi.fn<NativeAdapter['read']>(async () => {
        call += 1;
        if (call === 1) return { ok: false, code: 'unauthorized', message: 'token revoked' };
        return { ok: true, value: { status: 'scheduled', url: null } };
      }),
    });
    const outcome = await confirmThrice(recovering, scheduled({ nextEventAt: CONFIRM_AT }));

    expect(outcome).toMatchObject({ status: 'failed', code: 'publish_unknown', requiresUser: true });
    expect(outcome?.native?.confirmFailureCode).toBeUndefined();
    expect(outcome?.detail).toBe('native confirm still scheduled after 3 checks');
    expect(outcome?.error).toBeNull();
  });

  it('fails the account with a clear message when the item is gone', async () => {
    const gone = adapter({
      read: vi.fn<NativeAdapter['read']>(async () => ({ ok: true, value: { status: 'missing', url: null } })),
    });
    const { deps, store, slot } = build({
      now: CONFIRM_FIRE,
      outcomes: [scheduled({ nextEventAt: CONFIRM_AT })],
      adapter: gone,
    });

    await publishSlot(deps, slot);

    const outcome = lastOutcomes(store)[0];
    expect(outcome).toMatchObject({ status: 'failed', code: 'publish_unknown', requiresUser: true });
    expect(outcome?.native).toMatchObject({ status: 'cancelled', checks: 1, confirmFailureCode: 'not_found' });
    expect(outcome?.error).toBe('YouTube no longer has this scheduled post, so it was not published');
    expect(outcome?.detail).toBe('native confirm not_found after 1 check: YouTube no longer has this scheduled post, so it was not published');
    expect(outcome?.nextEventAt).toBeUndefined();
  });

  it('posts the saved first comment once when YouTube shows the video public', async () => {
    const events: string[] = [];
    const { deps, store, slot } = build({
      now: CONFIRM_FIRE,
      outcomes: [scheduled({ nextEventAt: CONFIRM_AT, pendingFirstComment: 'Link in bio', firstCommentState: 'pending' })],
    });
    const postComment = vi.fn(async () => {
      expect(lastOutcomes(store)[0]).toMatchObject({
        status: 'published',
        firstCommentState: 'posting',
        nextEventAt: CONFIRM_FIRE.toISOString(),
        native: { status: 'confirmed' },
      });
    });
    const native = deps.native;
    if (native === undefined) throw new Error('native deps missing');
    deps.native = { ...native, adapter: () => adapter({ postComment }).adapter };
    deps.track = (event) => {
      events.push(event);
    };

    await publishSlot(deps, slot);

    expect(postComment).toHaveBeenCalledTimes(1);
    expect(postComment).toHaveBeenCalledWith(expect.objectContaining({ remoteId: 'vid-1' }), 'Link in bio');
    expect(events).toEqual(['video_publish_started', 'video_native_confirmed', 'video_published']);
    const outcome = lastOutcomes(store)[0];
    expect(outcome).toMatchObject({ status: 'published', firstCommentState: 'posted', pendingFirstComment: 'Link in bio' });
    expect(outcome?.nextEventAt).toBeUndefined();
    const postedBeforeFinish = store.updates.some((fields) => {
      const outcomes = fields.publish_outcomes as AccountOutcome[] | undefined;
      return fields.status === undefined && outcomes?.[0]?.firstCommentState === 'posted';
    });
    expect(postedBeforeFinish).toBe(true);
  });

  it('posts the deferred comment when a confirmed video still owes it', async () => {
    const held = scheduled({
      status: 'published',
      pendingFirstComment: 'Link in bio',
      firstCommentState: 'pending',
      native: { network: 'youtube', remoteId: 'vid-1', publishAt: SLOT_AT, syncedVersion: 1, status: 'confirmed' },
    });
    delete held.nextEventAt;
    const { deps, store, slot } = build({
      now: CONFIRM_FIRE,
      outcomes: [held],
    });
    const postComment = vi.fn(async () => {
      expect(lastOutcomes(store)[0]).toMatchObject({ firstCommentState: 'posting' });
    });
    const native = deps.native;
    if (native === undefined) throw new Error('native deps missing');
    deps.native = { ...native, adapter: () => adapter({ postComment }).adapter };

    await publishSlot(deps, slot);

    expect(postComment).toHaveBeenCalledTimes(1);
    expect(lastOutcomes(store)[0]).toMatchObject({ status: 'published', firstCommentState: 'posted' });
    expect(lastOutcomes(store)[0]?.nextEventAt).toBeUndefined();
  });

  it('does not post the deferred comment while YouTube has not confirmed the video', async () => {
    const postComment = vi.fn(async () => undefined);
    const held = scheduled({
      pendingFirstComment: 'Link in bio',
      firstCommentState: 'pending',
      native: { network: 'youtube', remoteId: 'vid-1', publishAt: SLOT_AT, syncedVersion: 1, status: 'unknown' },
    });
    const { deps, slot } = build({
      now: CONFIRM_FIRE,
      outcomes: [held],
      adapter: adapter({ postComment }),
    });

    await publishSlot(deps, slot);

    expect(postComment).not.toHaveBeenCalled();
  });

  it('does not post again when a comment attempt was already sent to YouTube', async () => {
    const postComment = vi.fn(async () => undefined);
    const held = scheduled({
      status: 'published',
      pendingFirstComment: 'Link in bio',
      firstCommentState: 'posting',
      native: { network: 'youtube', remoteId: 'vid-1', publishAt: SLOT_AT, syncedVersion: 1, status: 'confirmed' },
    });
    delete held.nextEventAt;
    const events: string[] = [];
    const { deps, store, slot } = build({
      now: CONFIRM_FIRE,
      outcomes: [held],
      adapter: adapter({ postComment }),
    });
    deps.track = (event) => {
      events.push(event);
    };

    await publishSlot(deps, slot);

    expect(postComment).not.toHaveBeenCalled();
    expect(lastOutcomes(store)[0]).toMatchObject({
      firstCommentState: 'failed',
      warnings: ['FIRST_COMMENT_FAILED'],
    });
    expect(events).toContain('video_native_comment_failed');
  });

  it('does not post the deferred comment again when confirm runs on an already posted comment', async () => {
    const postComment = vi.fn(async () => undefined);
    const { deps, slot } = build({
      now: CONFIRM_FIRE,
      outcomes: [scheduled({
        nextEventAt: CONFIRM_AT,
        pendingFirstComment: 'Link in bio',
        firstCommentState: 'posted',
      })],
      adapter: adapter({ postComment }),
    });

    await publishSlot(deps, slot);

    expect(postComment).not.toHaveBeenCalled();
  });

  it('keeps the post published and records a warning when the deferred comment fails', async () => {
    const postComment = vi.fn(async () => {
      throw new Error('YOUTUBE_COMMENT_FAILED: insufficient permissions');
    });
    const events: Array<[string, Record<string, unknown>]> = [];
    const { deps, store, slot } = build({
      now: CONFIRM_FIRE,
      outcomes: [scheduled({ nextEventAt: CONFIRM_AT, pendingFirstComment: 'Link in bio', firstCommentState: 'pending' })],
      adapter: adapter({ postComment }),
    });
    deps.track = (event, properties) => {
      events.push([event, properties]);
    };

    await publishSlot(deps, slot);

    const outcome = lastOutcomes(store)[0];
    expect(outcome).toMatchObject({
      status: 'published',
      firstCommentState: 'failed',
      warnings: ['FIRST_COMMENT_FAILED'],
    });
    expect(events.map(([name]) => name)).toEqual([
      'video_publish_started',
      'video_native_confirmed',
      'video_native_comment_failed',
      'video_published',
    ]);
    expect(events[2]?.[1]).toMatchObject({ code: 'FIRST_COMMENT_FAILED', videoId: 'vid-1' });
  });

  it('records the comment failure when the network has no way to post it', async () => {
    const events: string[] = [];
    const { deps, store, slot } = build({
      now: CONFIRM_FIRE,
      outcomes: [scheduled({ nextEventAt: CONFIRM_AT, pendingFirstComment: 'Link in bio', firstCommentState: 'pending' })],
    });
    deps.track = (event) => {
      events.push(event);
    };

    await publishSlot(deps, slot);

    expect(lastOutcomes(store)[0]).toMatchObject({
      status: 'published',
      firstCommentState: 'failed',
      warnings: ['FIRST_COMMENT_FAILED'],
    });
    expect(events).toEqual(['video_publish_started', 'video_native_confirmed', 'video_native_comment_failed', 'video_published']);
  });
});
