import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import type { NativeAdapter, NativeTarget } from '@/lib/native/adapter';
import { seedSlotOutcomes } from '@/lib/native/seed';
import { ATTEMPT_LEASE_SECONDS } from '@/lib/publisher/constants';
import type { NativePublisherDeps } from '@/lib/publisher/native-deps';
import { publishSlot, type PublishSlotDeps } from '@/lib/publisher/publish-slot';
import type { PublishFn } from '@/lib/publisher/publish-accounts';
import type { AccountOutcome, PublishSlot } from '@/lib/publisher/types';
import type { PublishContentResult } from '@/lib/upload/publish-content';
import { NOW, UPLOAD_ID, emptyAccountIds, makeSchedule, makeSlot, makeStore } from './helpers';
import { dispatchAtOf } from './migration-131-dispatch-at';

const VIDEO = `${UPLOAD_ID}.mp4`;
const SLOT_AT = '2026-11-30T18:00:00.000Z';
const ACCESS_CHECK_AT = '2026-11-30T17:45:00.000Z';
const CONFIRM_AT = '2026-11-30T18:05:00.000Z';

function completed(results: Array<Record<string, unknown>>): PublishContentResult {
  return { ok: true, response: { success: results.some((r) => r.success === true), results: results as never } };
}

function bothProviders(): PublishSlot {
  return makeSlot({
    slotAt: SLOT_AT,
    mediaKind: 'upload',
    mediaRef: UPLOAD_ID,
    schedule: makeSchedule({
      providers: ['youtube', 'instagram'],
      accountIds: { ...emptyAccountIds(), youtube: ['yt-1'], instagram: ['ig-1'] },
    }),
  });
}

interface Spies {
  publish: ReturnType<typeof vi.fn<PublishFn>>;
  removed: NativeTarget[];
  read: NativeTarget[];
}

function build(input: { now: Date; outcomes: AccountOutcome[]; publish?: ReturnType<typeof vi.fn<PublishFn>> }) {
  const store = makeStore({ personaBoundAccounts: vi.fn(async () => ({ youtube: ['yt-1'], instagram: ['ig-1'] })) });
  const removed: NativeTarget[] = [];
  const read: NativeTarget[] = [];
  const adapter: NativeAdapter = {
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
      return { ok: true, value: { status: 'published', url: 'https://www.youtube.com/watch?v=vid-9' } };
    },
  };
  const publish =
    input.publish ??
    vi.fn<PublishFn>(async (request) =>
      request.provider === 'youtube'
        ? completed([{ accountId: 'yt-1', success: true, videoId: 'vid-9', videoUrl: 'https://www.youtube.com/watch?v=vid-9' }])
        : completed([{ accountId: 'ig-1', success: true, permalink: 'https://instagram.com/p/1' }]),
    );
  const native: NativePublisherDeps = {
    adapter: () => adapter,
    accessUntil: async () => new Date('2026-12-31T00:00:00.000Z'),
    expireSlot: vi.fn(async () => undefined),
  };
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
  const slot = { ...bothProviders(), outcomes: input.outcomes };
  const spies: Spies = { publish, removed, read };
  return { deps, store, slot, spies };
}

function outcomesOf(store: ReturnType<typeof makeStore>): AccountOutcome[] {
  const update = [...store.updates].reverse().find((fields) => fields.publish_outcomes !== undefined);
  return (update?.publish_outcomes ?? []) as AccountOutcome[];
}

function statusOf(store: ReturnType<typeof makeStore>): unknown {
  return store.updates.at(-1)?.status;
}

describe('a post that is native on YouTube and published by the alarm on Instagram', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uploads the YouTube video now and leaves Instagram for its own publish time', async () => {
    const { deps, store, slot, spies } = build({ now: NOW, outcomes: [] });

    const published = await publishSlot(deps, slot);

    expect(published).toBe(false);
    expect(spies.publish).toHaveBeenCalledTimes(1);
    expect(spies.publish.mock.calls[0]![0].provider).toBe('youtube');
    expect(spies.publish.mock.calls[0]![0].formData.get('publishAt')).toBe(SLOT_AT);
    const outcomes = outcomesOf(store);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      provider: 'youtube',
      accountId: 'yt-1',
      video: VIDEO,
      status: 'scheduled',
      nextEventAt: ACCESS_CHECK_AT,
    });
    expect(statusOf(store)).toBe('publishing');
    expect(store.updates.at(-1)).toMatchObject({ publish_not_before: ACCESS_CHECK_AT });
  });

  it('replaces the seeded upload placeholder with the real YouTube outcome', async () => {
    const seeded: AccountOutcome = {
      provider: 'youtube',
      accountId: 'yt-1',
      video: '',
      status: 'scheduled_pending',
      attempts: 0,
      code: null,
      requiresUser: false,
      notice: null,
      error: null,
      retryAt: null,
      nextEventAt: NOW.toISOString(),
    };
    const { deps, store, slot, spies } = build({ now: NOW, outcomes: [seeded] });

    await publishSlot(deps, slot);

    expect(spies.publish).toHaveBeenCalledTimes(1);
    const outcomes = outcomesOf(store);
    expect(outcomes.filter((outcome) => outcome.provider === 'youtube')).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({ provider: 'youtube', video: VIDEO, status: 'scheduled' });
    expect(outcomes.some((outcome) => outcome.video === '')).toBe(false);
  });

  it('leaves the slot for its publish time when the account no longer schedules natively', async () => {
    const seeded: AccountOutcome = {
      provider: 'facebook',
      accountId: 'fb-1',
      video: '',
      status: 'scheduled_pending',
      attempts: 0,
      code: null,
      requiresUser: false,
      notice: null,
      error: null,
      retryAt: null,
      nextEventAt: '2026-11-29T12:00:00.000Z',
    };
    const slot = makeSlot({
      slotAt: '2027-09-30T18:00:00.000Z',
      mediaKind: 'upload',
      mediaRef: UPLOAD_ID,
      schedule: makeSchedule({
        providers: ['facebook'],
        accountIds: { ...emptyAccountIds(), facebook: ['fb-1'] },
      }),
    });
    const store = makeStore({ personaBoundAccounts: vi.fn(async () => ({ facebook: ['fb-1'] })) });
    const deps: PublishSlotDeps = {
      store,
      publish: vi.fn(async () => completed([{ accountId: 'fb-1', success: true, permalink: 'https://fb/1' }])),
      clock: () => NOW,
      track: vi.fn(),
      discord: vi.fn(async () => true),
      mailFailed: vi.fn(async () => undefined),
      mailPartial: vi.fn(async () => undefined),
      mailThumbnail: vi.fn(async () => undefined),
      mailRetrying: vi.fn(async () => undefined),
      newLogId: () => 'log-1',
      leaseSeconds: ATTEMPT_LEASE_SECONDS,
      native: {
        adapter: () => {
          throw new Error('this facebook post is past the native window');
        },
        accessUntil: async () => new Date('2026-12-31T00:00:00.000Z'),
        expireSlot: vi.fn(async () => undefined),
      },
    };

    const published = await publishSlot(deps, { ...slot, outcomes: [seeded] });

    expect(published).toBe(false);
    expect(store.updates.at(-1)).toMatchObject({ status: 'ready', publish_not_before: null });
    expect(store.updates.at(-1)?.publish_outcomes).toEqual([
      {
        provider: 'facebook',
        accountId: 'fb-1',
        video: '',
        status: 'scheduled_pending',
        attempts: 0,
        code: null,
        requiresUser: false,
        notice: null,
        error: null,
        retryAt: null,
      },
    ]);
    expect(deps.publish).not.toHaveBeenCalled();
  });

  it('publishes Instagram at its own time and keeps the YouTube item untouched', async () => {
    const first = build({ now: NOW, outcomes: [] });
    await publishSlot(first.deps, first.slot);

    const second = build({ now: new Date(SLOT_AT), outcomes: outcomesOf(first.store) });
    await publishSlot(second.deps, second.slot);

    expect(second.spies.publish).toHaveBeenCalledTimes(1);
    expect(second.spies.publish.mock.calls[0]![0].provider).toBe('instagram');
    expect(second.spies.read).toEqual([]);
    const outcomes = outcomesOf(second.store);
    expect(outcomes.find((outcome) => outcome.provider === 'instagram')).toMatchObject({ status: 'published' });
    expect(outcomes.find((outcome) => outcome.provider === 'youtube')?.native).toMatchObject({
      remoteId: 'vid-9',
      status: 'scheduled',
    });
    expect(statusOf(second.store)).toBe('publishing');
  });

  it('closes the slot once the YouTube item confirms as published', async () => {
    const first = build({ now: NOW, outcomes: [] });
    await publishSlot(first.deps, first.slot);
    const second = build({ now: new Date(SLOT_AT), outcomes: outcomesOf(first.store) });
    await publishSlot(second.deps, second.slot);

    const third = build({ now: new Date('2026-11-30T18:06:00.000Z'), outcomes: outcomesOf(second.store) });
    const published = await publishSlot(third.deps, third.slot);

    expect(published).toBe(true);
    expect(third.spies.read).toHaveLength(1);
    expect(third.spies.publish).not.toHaveBeenCalled();
    expect(statusOf(third.store)).toBe('published');
    const youtube = outcomesOf(third.store).find((outcome) => outcome.provider === 'youtube');
    expect(youtube?.native?.status).toBe('confirmed');
    expect(youtube?.nextEventAt).toBeUndefined();
  });

  it('does nothing on a repeated fire of the same confirm', async () => {
    const first = build({ now: NOW, outcomes: [] });
    await publishSlot(first.deps, first.slot);
    const second = build({ now: new Date(SLOT_AT), outcomes: outcomesOf(first.store) });
    await publishSlot(second.deps, second.slot);
    const third = build({ now: new Date('2026-11-30T18:06:00.000Z'), outcomes: outcomesOf(second.store) });
    await publishSlot(third.deps, third.slot);

    const repeat = build({ now: new Date('2026-11-30T18:07:00.000Z'), outcomes: outcomesOf(third.store) });
    await publishSlot(repeat.deps, repeat.slot);

    expect(repeat.spies.publish).not.toHaveBeenCalled();
    expect(repeat.spies.read).toEqual([]);
    const youtube = outcomesOf(repeat.store).find((outcome) => outcome.provider === 'youtube');
    expect(youtube).toMatchObject({ status: 'published' });
    expect(outcomesOf(repeat.store).find((outcome) => outcome.provider === 'instagram')).toMatchObject({
      status: 'published',
    });
  });

  it('keeps waking the mixed post at its publish time once the YouTube upload is done', async () => {
    const now = new Date('2026-11-30T17:50:00.000Z');
    const { placeholders } = seedSlotOutcomes({
      slot: { status: 'ready', slotAt: SLOT_AT, mediaKind: 'upload', mediaStored: true, outcomes: [] },
      accounts: [
        { provider: 'youtube', accountId: 'yt-1' },
        { provider: 'instagram', accountId: 'ig-1' },
      ],
      now,
    });
    const before = dispatchAtOf({ status: 'ready', slotAt: SLOT_AT, publishNotBefore: null, outcomes: placeholders });
    expect(before).toEqual(now);

    const { deps, store, slot } = build({ now, outcomes: placeholders });
    await publishSlot(deps, slot);

    const outcomes = outcomesOf(store);
    expect(outcomes).toHaveLength(2);
    expect(outcomes.find((outcome) => outcome.provider === 'instagram')).toMatchObject({
      status: 'scheduled_pending',
      video: '',
    });
    const after = dispatchAtOf({
      status: String(statusOf(store)),
      slotAt: SLOT_AT,
      publishNotBefore: (store.updates.at(-1)?.publish_not_before ?? null) as string | null,
      outcomes,
    });
    expect(after).toEqual(new Date(SLOT_AT));
  });

  it('leaves both accounts alone before the access check is due', async () => {
    const first = build({ now: NOW, outcomes: [] });
    await publishSlot(first.deps, first.slot);
    const outcomes = outcomesOf(first.store);
    const youtube = outcomes[0];
    if (youtube === undefined) throw new Error('the upload did not store an outcome');

    const early = build({ now: new Date('2026-11-30T17:00:00.000Z'), outcomes: [{ ...youtube, nextEventAt: CONFIRM_AT }] });
    await publishSlot(early.deps, early.slot);

    expect(early.spies.publish).not.toHaveBeenCalled();
    expect(early.spies.read).toEqual([]);
    expect(outcomesOf(early.store)[0]?.nextEventAt).toBe(CONFIRM_AT);
  });
});
