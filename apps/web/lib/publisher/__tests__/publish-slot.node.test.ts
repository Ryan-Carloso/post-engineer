import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const syncSlotMediaExpiry = vi.fn(async () => 'scheduled');
vi.mock('@/lib/dispatch/media-expiry', () => ({
  syncSlotMediaExpiry: (...args: unknown[]) => syncSlotMediaExpiry(...(args as [])),
}));

import { logger } from '@/lib/logger';
import { WAKEUP_CALL_DEADLINE_MS, WAKEUP_WORK_BUDGET_MS } from '@/lib/publisher/constants';
import { failedOutcomes, failSlotPermanently, publishSlot, type PublishSlotDeps } from '@/lib/publisher/publish-slot';
import { DISPATCH_HOPS_EXHAUSTED_MESSAGE } from '@/lib/publisher/outcomes';
import type { NativeAdapter } from '@/lib/native/adapter';
import type { NativePublisherDeps } from '@/lib/publisher/native-deps';
import type { PublishFn } from '@/lib/publisher/publish-accounts';
import { ATTEMPT_LEASE_SECONDS } from '@/lib/publisher/constants';
import { blankOutcome } from '@/lib/publisher/outcomes';
import type { PublisherStore } from '@/lib/publisher/store-types';
import { loadOutcomes, type AccountOutcome, type PublishSlot } from '@/lib/publisher/types';
import type { PublishContentResult } from '@/lib/upload/publish-content';
import { MP4_BYTES, NOW, PERSONA_ID, SLOT_ID, UPLOAD_ID, USER_ID, emptyAccountIds, makeSchedule, makeSlot, makeStore, mediaFile, readyUpload } from './helpers';
import { dispatchAtOf } from './migration-131-dispatch-at';

function completed(results: Array<Record<string, unknown>>): PublishContentResult {
  return { ok: true, response: { success: results.some((r) => r.success === true), results: results as never } };
}

function rejected(status: number, errorCode: string, error: string): PublishContentResult {
  return { ok: false, status, errorCode: errorCode as never, error, cause: new Error(error) };
}

function build(publish: PublishFn, storeOverrides: Partial<PublisherStore> = {}, clock: () => Date = () => NOW) {
  const store = makeStore(storeOverrides);
  const events: Array<[string, Record<string, unknown>]> = [];
  const deps: PublishSlotDeps = {
    store,
    publish,
    clock,
    track: (event, properties) => {
      events.push([event, properties]);
    },
    discord: vi.fn(async () => true),
    mailFailed: vi.fn(async () => undefined),
    mailPartial: vi.fn(async () => undefined),
    mailThumbnail: vi.fn(async () => undefined),
    mailRetrying: vi.fn(async () => undefined),
    newLogId: () => 'log-1',
    leaseSeconds: ATTEMPT_LEASE_SECONDS,
  };
  return { deps, store, events };
}

const publishedOk = (): PublishFn => vi.fn(async () => completed([{ accountId: 'yt-1', success: true, videoUrl: 'https://yt/1' }]));
const eventNames = (events: Array<[string, unknown]>): string[] => events.map(([name]) => name);

function twoProviders(overrides: Partial<PublishSlot> = {}) {
  return makeSlot({
    schedule: makeSchedule({
      providers: ['youtube', 'bluesky'],
      accountIds: { ...emptyAccountIds(), youtube: ['yt-1'], bluesky: ['bs-1'] },
    }),
    ...overrides,
  });
}

describe('publishSlot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('publishes an upload slot, marks it published, schedules its bytes for removal a day later and notifies', async () => {
    const { deps, store, events } = build(publishedOk());
    const published = await publishSlot(deps, makeSlot());

    expect(published).toBe(true);
    expect(store.updates.at(-1)).toMatchObject({
      status: 'published',
      published_at: NOW.toISOString(),
      publish_not_before: null,
      publish_attempts: 1,
    });
    expect(store.removeStorageObject).not.toHaveBeenCalled();
    expect(store.updates.at(-1)).toMatchObject({
      media_expires_at: new Date(NOW.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    });
    expect(syncSlotMediaExpiry).toHaveBeenCalledWith(SLOT_ID);
    expect(store.retainSlotMedia).not.toHaveBeenCalled();
    expect(eventNames(events)).toEqual(['video_publish_started', 'video_published']);
    expect(events[1]![1]).toMatchObject({ slotId: SLOT_ID, user_id: USER_ID, providers: ['youtube'] });
    expect(deps.discord).toHaveBeenCalledWith(expect.stringContaining('Post published — persona: Maya | title: Porto in one minute | providers: youtube'));
    expect(deps.mailFailed).not.toHaveBeenCalled();
    expect(deps.mailPartial).not.toHaveBeenCalled();
  });

  it('outside a request, the owner mail and Discord post finish before publishSlot returns', async () => {
    const finished: string[] = [];
    const publish = vi.fn<PublishFn>(async () => rejected(400, 'publish_rejected', 'bad media'));
    const { deps } = build(publish);
    deps.mailFailed = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      finished.push('mail');
    });
    deps.discord = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      finished.push('discord');
    });
    await publishSlot(deps, makeSlot());
    expect(finished).toEqual(['mail', 'discord']);
  });

  it('a failed owner mail is logged and never fails the publish', async () => {
    const { deps } = build(publishedOk());
    deps.discord = vi.fn(async () => {
      throw new Error('discord down');
    });
    await expect(publishSlot(deps, makeSlot())).resolves.toBe(true);
    expect(logger.error).toHaveBeenCalledWith('[after-response] discord published failed', expect.any(Error));
  });

  it('a resumed slot does not emit video_publish_started again', async () => {
    const { deps, events } = build(publishedOk());
    await publishSlot(deps, makeSlot({ resumed: true }));
    expect(eventNames(events)).toEqual(['video_published']);
  });

  it('emits video_publish_started when a non-resumed attempt already holds a scheduled native outcome', async () => {
    const held = {
      ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1),
      status: 'scheduled' as const,
      native: {
        network: 'youtube' as const,
        remoteId: 'vid-1',
        publishAt: '2026-12-01T12:00:00.000Z',
        syncedVersion: 1,
        status: 'scheduled' as const,
      },
    };
    const { deps, events } = build(publishedOk());
    await publishSlot(deps, makeSlot({ outcomes: [held] }));
    expect(eventNames(events)[0]).toBe('video_publish_started');
  });

  it('does not emit video_publish_started when the confirm claim is resumed', async () => {
    const held = {
      ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1),
      status: 'scheduled' as const,
      native: {
        network: 'youtube' as const,
        remoteId: 'vid-1',
        publishAt: '2026-12-01T12:00:00.000Z',
        syncedVersion: 1,
        status: 'scheduled' as const,
      },
    };
    const { deps, events } = build(publishedOk());
    await publishSlot(deps, makeSlot({ outcomes: [held], resumed: true }));
    expect(eventNames(events)).not.toContain('video_publish_started');
  });

  it('marks the claimed script used once the post publishes', async () => {
    const { deps, store } = build(publishedOk());
    await publishSlot(deps, makeSlot({ scriptId: 'script-1' }));
    expect(store.markScriptUsed).toHaveBeenCalledWith('script-1', USER_ID);
  });

  it('leaves the claimed script in production when the slot fails for good', async () => {
    const publish = vi.fn<PublishFn>(async () => rejected(400, 'publish_rejected', 'bad media'));
    const { deps, store } = build(publish);
    await publishSlot(deps, makeSlot({ scriptId: 'script-1' }));
    expect(store.markScriptUsed).not.toHaveBeenCalled();
  });

  it('leaves the claimed script in production when the slot is only retrying', async () => {
    const publish = vi.fn<PublishFn>(async () => rejected(503, 'transient', 'upstream busy'));
    const { deps, store } = build(publish);
    await publishSlot(deps, makeSlot({ scriptId: 'script-1' }));
    expect(store.markScriptUsed).not.toHaveBeenCalled();
  });

  it('does not mark a script when the post was not made from one', async () => {
    const { deps, store } = build(publishedOk());
    await publishSlot(deps, makeSlot());
    expect(store.markScriptUsed).not.toHaveBeenCalled();
  });

  it('sets the owner metrics alarm once the post publishes', async () => {
    const { deps } = build(publishedOk());
    const onPublished = vi.fn(async () => 'scheduled');
    await publishSlot({ ...deps, onPublished }, makeSlot());
    expect(onPublished).toHaveBeenCalledWith(USER_ID);
  });

  it('sets no metrics alarm when the post did not publish', async () => {
    const publish = vi.fn<PublishFn>(async () => rejected(400, 'publish_rejected', 'bad media'));
    const { deps } = build(publish);
    const onPublished = vi.fn(async () => 'scheduled');
    await publishSlot({ ...deps, onPublished }, makeSlot());
    expect(onPublished).not.toHaveBeenCalled();
  });

  it('one provider failing and another publishing is a partial publish: published, alerted, media kept for a retry', async () => {
    const publish = vi
      .fn<PublishFn>()
      .mockResolvedValueOnce(rejected(400, 'publish_rejected', 'bad media'))
      .mockResolvedValueOnce(completed([{ accountId: 'bs-1', success: true, postId: 'p1' }]));
    const { deps, store, events } = build(publish);
    const published = await publishSlot(deps, twoProviders());

    expect(published).toBe(true);
    expect(store.updates.at(-1)).toMatchObject({ status: 'published' });
    expect(store.removeStorageObject).not.toHaveBeenCalled();
    expect(store.retainSlotMedia).toHaveBeenCalledWith(SLOT_ID, NOW);
    expect(eventNames(events)).toEqual(['video_publish_started', 'publish_provider_failed', 'video_published', 'video_publish_partial_failure']);
    expect(events[1]![1]).toMatchObject({ provider: 'youtube', error_code: 'publish_rejected', terminal: true, attempts: 1 });
    expect(events[3]![1]).toMatchObject({ failed_providers: ['youtube'], published_providers: ['bluesky'], reason: 'youtube', error_code: 'publish_rejected', failed_provider_errors: ['youtube:publish_rejected'] });
    expect(deps.discord).toHaveBeenCalledWith('⚠️ Partial publish — slot: slot-1 | failed providers: youtube');
    expect(deps.mailPartial).toHaveBeenCalledWith({
      userId: USER_ID,
      slotId: SLOT_ID,
      title: 'Porto in one minute',
      persona: 'Maya',
      failures: [{ provider: 'youtube', accountId: 'yt-1', reason: 'YouTube did not publish.', code: 'publish_rejected', requiresUser: false }],
    });
  });

  it('a partial publish that failed only on user problems skips the partial Discord alert but still mails the owner', async () => {
    const publish = vi
      .fn<PublishFn>()
      .mockResolvedValueOnce(completed([{ accountId: 'yt-1', success: false, error: 'revoked', errorCode: 'token_expired' }]))
      .mockResolvedValueOnce(completed([{ accountId: 'bs-1', success: true, postId: 'p1' }]));
    const { deps } = build(publish);
    await publishSlot(deps, twoProviders());
    const messages = vi.mocked(deps.discord).mock.calls.map(([message]) => message);
    expect(messages.some((message) => message.startsWith('⚠️ Partial publish'))).toBe(false);
    expect(messages.some((message) => message.includes('reconnect YouTube'))).toBe(true);
    expect(deps.mailPartial).toHaveBeenCalledTimes(1);
  });

  it('a carried terminal youtube failure classifies the partial, never the retry of a sibling, and is not reported twice', async () => {
    const carried = {
      ...blankOutcome('youtube', 'yt-1', `${UPLOAD_ID}.mp4`, 3),
      status: 'failed',
      code: 'upload_limit',
      requiresUser: true,
      error: 'upload limit reached',
    };
    const retryPublish = vi.fn<PublishFn>(async () => rejected(503, 'transient', 'upstream busy'));
    const first = build(retryPublish);
    await publishSlot(first.deps, twoProviders({ outcomes: [carried], resumed: true, attempts: 3 }));

    const retryEvent = first.events.find(([name]) => name === 'video_publish_failed');
    expect(retryEvent?.[1]).toMatchObject({
      retryable: true,
      error_code: 'transient',
      failed_provider: 'bluesky',
    });
    const firstProviderFailures = first.events.filter(([name]) => name === 'publish_provider_failed');
    expect(firstProviderFailures).toHaveLength(1);
    expect(firstProviderFailures[0]?.[1]).toMatchObject({
      provider: 'bluesky',
      error_code: 'transient',
      terminal: false,
      attempts: 1,
    });

    const saved = first.store.updates.at(-1)?.publish_outcomes;
    const outcomes = (Array.isArray(saved) ? (saved as AccountOutcome[]) : []).map((outcome) =>
      outcome.provider === 'bluesky' ? { ...outcome, retryAt: '2026-11-27T11:00:00.000Z' } : outcome,
    );
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'bs-1', success: true, postId: 'p1' }]));
    const second = build(publish);
    const published = await publishSlot(second.deps, twoProviders({ outcomes, resumed: true, attempts: 3 }));

    expect(published).toBe(true);
    expect(second.events.filter(([name]) => name === 'publish_provider_failed')).toEqual([]);
    const partial = second.events.find(([name]) => name === 'video_publish_partial_failure');
    expect(partial?.[1]).toMatchObject({
      failed_providers: ['youtube'],
      published_providers: ['bluesky'],
      error_code: 'upload_limit',
      failed_provider: 'youtube',
      failed_provider_errors: ['youtube:upload_limit'],
    });
    expect(JSON.stringify(second.events)).not.toContain('upload limit reached');
  });

  it('every provider failing for good fails the slot once with the failed accounts, keeps the media for a retry and alerts', async () => {
    const publish = vi.fn<PublishFn>(async () => rejected(400, 'publish_rejected', 'bad media'));
    const { deps, store, events } = build(publish);
    const published = await publishSlot(deps, makeSlot());

    expect(published).toBe(false);
    expect(store.updates.at(-1)).toMatchObject({
      status: 'failed',
      error: 'publish failed after 1 attempts: all providers failed: youtube',
      publish_not_before: null,
      publish_attempts: 1,
    });
    expect(store.removeStorageObject).not.toHaveBeenCalled();
    expect(store.retainSlotMedia).toHaveBeenCalledTimes(1);
    expect(store.retainSlotMedia).toHaveBeenCalledWith(SLOT_ID, NOW);
    expect(eventNames(events)).toEqual(['video_publish_started', 'publish_provider_failed', 'video_publish_failed']);
    expect(events[2]![1]).toMatchObject({ retryable: false, attempts: 1 });
    expect(deps.mailFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: USER_ID,
        slotId: SLOT_ID,
        failures: [{ provider: 'youtube', accountId: 'yt-1', reason: 'YouTube did not publish.', code: 'publish_rejected', requiresUser: false }],
      }),
    );
    expect(deps.discord).toHaveBeenCalledWith(expect.stringContaining('❌ Slot failed — persona: Maya | title: Porto in one minute | reason: all providers failed: youtube'));
    expect(JSON.stringify(events)).not.toContain('bad media');
  });

  it('records the provider error and the classified code when an upload limit is parked for later', async () => {
    const limit = 'YouTube upload session failed (HTTP 400: uploadLimitExceeded: The user has exceeded the number of videos they may upload.)';
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-1', success: false, error: limit, errorCode: 'upload_limit' }]),
    );
    const { deps, store, events } = build(publish);
    const published = await publishSlot(deps, makeSlot());

    expect(published).toBe(false);
    expect(store.updates.at(-1)).toMatchObject({
      status: 'publishing',
      publish_not_before: '2026-11-27T18:00:00.000Z',
    });
    expect(deps.mailFailed).not.toHaveBeenCalled();
    expect(events.at(-1)).toEqual([
      'video_publish_failed',
      expect.objectContaining({
        retryable: true,
        error_code: 'upload_limit',
        failed_provider: 'youtube',
      }),
    ]);
    expect(events.some((event) => event[0] === 'publish_provider_failed' && event[1].error_code === 'upload_limit' && event[1].terminal === false && event[1].attempts === 1)).toBe(true);
    expect(JSON.stringify(events)).not.toContain('uploadLimitExceeded');
  });

  it('parks a partial publish whose only failure is Hive RC quota, keeps media and mails the retry once', async () => {
    const publish = vi.fn<PublishFn>(async (input) =>
      input.provider === 'youtube'
        ? completed([{ accountId: 'yt-1', success: true, videoUrl: 'https://yt/1' }])
        : completed([{
          accountId: 'projeto-europa',
          success: false,
          error: 'Hive RC mana is insufficient for this post.',
          errorCode: 'rc_quota',
          detail: 'has_mana: Account: projeto-europa has 1 RC, needs 2 RC',
        }]),
    );
    const { deps, store } = build(publish, {
      personaBoundAccounts: vi.fn(async () => ({ youtube: ['yt-1'], '3speak': ['projeto-europa'] })),
    });
    const slot = makeSlot({
      schedule: makeSchedule({
        providers: ['youtube', '3speak'],
        accountIds: { ...emptyAccountIds(), youtube: ['yt-1'], '3speak': ['projeto-europa'] },
      }),
    });
    const published = await publishSlot(deps, slot);
    expect(published).toBe(false);
    expect(store.updates.at(-1)).toMatchObject({ status: 'publishing' });
    const outcomes = store.updates.at(-1)?.publish_outcomes as Array<Record<string, unknown>>;
    const parked = outcomes.find((outcome) => outcome.provider === '3speak');
    expect(parked).toMatchObject({ status: 'retrying', code: 'rc_quota', requiresUser: false, attempts: 0, notice: null });
    const waitMs = Date.parse(String(parked?.retryAt)) - NOW.getTime();
    expect(waitMs).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000);
    expect(waitMs).toBeLessThanOrEqual(26 * 60 * 60 * 1000);
    expect(store.retainSlotMedia).toHaveBeenCalledWith(SLOT_ID, NOW);
    expect(deps.mailPartial).not.toHaveBeenCalled();
    expect(deps.mailFailed).not.toHaveBeenCalled();
    expect(deps.mailRetrying).toHaveBeenCalledTimes(1);
    expect(deps.mailRetrying).toHaveBeenCalledWith(expect.objectContaining({
      userId: USER_ID,
      slotId: SLOT_ID,
      retryAt: parked?.retryAt,
      failures: [expect.objectContaining({ provider: '3speak', accountId: 'projeto-europa', code: 'rc_quota', requiresUser: false })],
    }));
  });

  it('fails a slot terminally when an RC quota park has waited past the bound', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([{
        accountId: 'projeto-europa',
        success: false,
        error: 'Hive RC mana is insufficient for this post.',
        errorCode: 'rc_quota',
        detail: 'has_mana: Account: projeto-europa has 1 RC, needs 2 RC',
      }]),
    );
    const { deps, store, events } = build(publish, {
      personaBoundAccounts: vi.fn(async () => ({ '3speak': ['projeto-europa'] })),
    });
    const parked = {
      ...blankOutcome('3speak', 'projeto-europa', `${UPLOAD_ID}.mp4`, 2),
      code: 'rc_quota',
      retryAt: '2026-11-27T11:00:00.000Z',
      rcQuotaFirstFailedAt: new Date(NOW.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString(),
    };
    const slot = makeSlot({
      outcomes: [parked],
      resumed: true,
      attempts: 2,
      schedule: makeSchedule({
        providers: ['3speak'],
        accountIds: { ...emptyAccountIds(), '3speak': ['projeto-europa'] },
      }),
    });
    const published = await publishSlot(deps, slot);

    expect(published).toBe(false);
    expect(store.updates.at(-1)).toMatchObject({ status: 'failed', publish_not_before: null });
    const outcomes = store.updates.at(-1)?.publish_outcomes as Array<Record<string, unknown>>;
    const finished = outcomes.find((outcome) => outcome.provider === '3speak');
    expect(finished).toMatchObject({
      status: 'failed',
      code: 'rc_quota',
      requiresUser: true,
      retryAt: null,
      detail: 'has_mana: Account: projeto-europa has 1 RC, needs 2 RC',
    });
    expect(finished?.notice).toContain('Automatic retries are finished');
    expect(finished).not.toHaveProperty('rcQuotaFirstFailedAt');
    expect(store.retainSlotMedia).toHaveBeenCalledWith(SLOT_ID, NOW);
    expect(deps.mailRetrying).not.toHaveBeenCalled();
    expect(deps.mailFailed).toHaveBeenCalledTimes(1);
    expect(events.some((event) => event[0] === 'publish_provider_failed' && event[1].error_code === 'rc_quota' && event[1].terminal === true)).toBe(true);
  });

  it('waits for the provider Retry-After when it is later than the scheduled upload-limit backoff', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([
        {
          accountId: 'yt-1',
          success: false,
          error: 'rate limited',
          errorCode: 'upload_limit',
          retryAfterSeconds: 90_000,
        },
      ]),
    );
    const { deps, store } = build(publish);
    const published = await publishSlot(deps, makeSlot());

    expect(published).toBe(false);
    const expected = new Date(NOW.getTime() + 90_000 * 1000).toISOString();
    expect(store.updates.at(-1)).toMatchObject({ status: 'publishing', publish_not_before: expected });
    const outcomes = store.updates.at(-1)?.publish_outcomes;
    expect(outcomes).toEqual([expect.objectContaining({ retryAt: expected, retryAfterSeconds: 90_000 })]);
  });

  it('fails an upload limit after every attempt without putting the provider body in Discord or the stored error', async () => {
    const limit = 'YouTube upload session failed (HTTP 400: uploadLimitExceeded: The user has exceeded the number of videos they may upload.)';
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-1', success: false, error: limit, errorCode: 'upload_limit' }]),
    );
    const { deps, store, events } = build(publish);
    let outcomes: AccountOutcome[] = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const carried = outcomes.map((outcome) => ({ ...outcome, retryAt: '2026-11-27T11:00:00.000Z' }));
      await publishSlot(deps, makeSlot({ outcomes: carried, resumed: attempt > 0 }));
      const saved = store.updates.at(-1)?.publish_outcomes;
      outcomes = Array.isArray(saved) ? (saved as AccountOutcome[]) : [];
    }

    const stored = store.updates.at(-1);
    expect(stored).toMatchObject({ status: 'failed' });
    expect(String(stored?.error)).toContain('all providers failed: youtube');
    expect(String(stored?.error)).not.toContain('uploadLimitExceeded');
    expect(deps.discord).toHaveBeenCalledWith(expect.not.stringContaining('uploadLimitExceeded'));
    expect(deps.mailFailed).toHaveBeenCalledWith(expect.not.objectContaining({
      reason: expect.stringContaining('uploadLimitExceeded'),
    }));
    expect(deps.mailFailed).toHaveBeenCalledWith(expect.objectContaining({
      failures: [expect.objectContaining({ reason: expect.not.stringContaining('uploadLimitExceeded') })],
    }));
    expect(deps.mailFailed).toHaveBeenCalledWith(expect.objectContaining({
      failures: [expect.objectContaining({ reason: expect.stringContaining('upload or rate limit') })],
    }));
    expect(events.at(-1)?.[1]).toMatchObject({ error_code: 'upload_limit', retryable: false });
    expect(JSON.stringify(events)).not.toContain('uploadLimitExceeded');
  });

  it('a transient failure parks the slot publishing until the soonest retry and keeps the media', async () => {
    const publish = vi.fn<PublishFn>(async () => rejected(503, 'transient', 'upstream busy'));
    const { deps, store, events } = build(publish);
    const published = await publishSlot(deps, makeSlot());

    expect(published).toBe(false);
    expect(store.updates.at(-1)).toMatchObject({
      status: 'publishing',
      publish_not_before: '2026-11-27T12:00:30.000Z',
      publish_attempts: 1,
    });
    expect(store.removeStorageObject).not.toHaveBeenCalled();
    expect(deps.mailFailed).not.toHaveBeenCalled();
    expect(events.at(-1)).toEqual(['video_publish_failed', expect.objectContaining({ retryable: true, attempts: 1 })]);
  });

  it('keeps the claimed bytes and rethrows when the published write fails after a successful publish', async () => {
    const { deps, store } = build(publishedOk());
    const original = vi.mocked(store.updateSlot).getMockImplementation()!;
    vi.mocked(store.updateSlot).mockImplementation(async (slotId, fields) => {
      if (fields.status === 'published') throw new Error('db down');
      return original(slotId, fields);
    });
    await expect(publishSlot(deps, makeSlot())).rejects.toThrow('db down');
    expect(store.removeStorageObject).not.toHaveBeenCalled();
  });

  it('keeps the claimed bytes and rethrows when the failed write fails after every provider failed', async () => {
    const publish = vi.fn<PublishFn>(async () => rejected(400, 'publish_rejected', 'bad media'));
    const { deps, store } = build(publish);
    const original = vi.mocked(store.updateSlot).getMockImplementation()!;
    vi.mocked(store.updateSlot).mockImplementation(async (slotId, fields) => {
      if (fields.status === 'failed') throw new Error('db down');
      return original(slotId, fields);
    });
    await expect(publishSlot(deps, makeSlot())).rejects.toThrow('db down');
    expect(store.removeStorageObject).not.toHaveBeenCalled();
  });

  it('still fails the slot and logs loudly when keeping the media fails', async () => {
    const publish = vi.fn<PublishFn>(async () => rejected(400, 'publish_rejected', 'bad media'));
    const { deps, store } = build(publish, { retainSlotMedia: vi.fn(async () => Promise.reject(new Error('rpc down'))) });
    const published = await publishSlot(deps, makeSlot());
    expect(published).toBe(false);
    expect(store.updates.at(-1)).toMatchObject({ status: 'failed' });
    expect(logger.error).toHaveBeenCalledWith('[publisher] failed slot media could not be kept for a retry', expect.any(Error), { slotId: SLOT_ID });
    expect(deps.mailFailed).toHaveBeenCalledTimes(1);
  });

  it('keeps the claimed bytes and rethrows when the retry parking write fails', async () => {
    const publish = vi.fn<PublishFn>(async () => rejected(503, 'transient', 'upstream busy'));
    const { deps, store } = build(publish);
    const original = vi.mocked(store.updateSlot).getMockImplementation()!;
    let calls = 0;
    vi.mocked(store.updateSlot).mockImplementation(async (slotId, fields) => {
      calls += 1;
      if (calls === 4) throw new Error('db down');
      return original(slotId, fields);
    });
    await expect(publishSlot(deps, makeSlot())).rejects.toThrow('db down');
    expect(store.removeStorageObject).not.toHaveBeenCalled();
  });

  it('keeps the claimed bytes and rethrows when persisting outcomes fails mid-publish', async () => {
    const { deps, store } = build(publishedOk());
    const original = vi.mocked(store.updateSlot).getMockImplementation()!;
    let calls = 0;
    vi.mocked(store.updateSlot).mockImplementation(async (slotId, fields) => {
      calls += 1;
      if (calls === 2) throw new Error('db down');
      return original(slotId, fields);
    });
    await expect(publishSlot(deps, makeSlot())).rejects.toThrow('db down');
    expect(store.removeStorageObject).not.toHaveBeenCalled();
  });

  it('never posts again to an account the held approval path already published (its outcome has no media name)', async () => {
    const heldPublished = { ...blankOutcome('youtube', 'yt-1', '', 1), status: 'published' };
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'bs-1', success: true, postId: 'p1' }]));
    const { deps, store } = build(publish);
    const slot = twoProviders();
    const published = await publishSlot(deps, { ...slot, outcomes: [heldPublished] });

    expect(published).toBe(true);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(vi.mocked(publish).mock.calls[0]?.[0].provider).toBe('bluesky');
    expect(store.updates.at(-1)).toMatchObject({
      media_expires_at: new Date(NOW.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    });
  });

  it('publishes YouTube with the tags and privacy stored on the slot', async () => {
    const publish = publishedOk();
    const { deps } = build(publish);
    await publishSlot(deps, makeSlot({ youtubeTags: ['porto', 'travel'], youtubePrivacy: 'private' }));

    const form = vi.mocked(publish).mock.calls[0]?.[0].formData;
    expect(form?.get('tags')).toBe('porto,travel');
    expect(form?.get('privacyStatus')).toBe('private');
  });

  it('picks the earliest retry time across accounts', async () => {
    const soon = { ...blankOutcome('youtube', 'yt-1', `${UPLOAD_ID}.mp4`, 1), retryAt: '2026-11-27T12:05:00.000Z' };
    const later = { ...blankOutcome('youtube', 'yt-2', `${UPLOAD_ID}.mp4`, 1), retryAt: '2026-11-27T12:20:00.000Z' };
    const slot = makeSlot({
      resumed: true,
      outcomes: [later, soon],
      schedule: makeSchedule({ accountIds: { ...emptyAccountIds(), youtube: ['yt-1', 'yt-2'] } }),
    });
    const { deps, store } = build(vi.fn<PublishFn>());
    await publishSlot(deps, slot);
    expect(store.updates.at(-1)).toMatchObject({ status: 'publishing', publish_not_before: '2026-11-27T12:05:00.000Z' });
  });

  it('fails a slot whose account is not bound to the persona before touching the media', async () => {
    const { deps, store, events } = build(vi.fn<PublishFn>(), { personaBoundAccounts: vi.fn(async () => ({ youtube: ['other'] })) });
    const published = await publishSlot(deps, makeSlot());

    expect(published).toBe(false);
    expect(store.personaBoundAccounts).toHaveBeenCalledWith(PERSONA_ID);
    expect(store.updates).toHaveLength(1);
    expect(store.updates[0]).toMatchObject({
      status: 'failed',
      error: 'account yt-1 is not bound to persona persona-1: bind it to the persona or remove it from the schedule',
    });
    expect(store.getVideoUpload).not.toHaveBeenCalled();
    expect(eventNames(events)).toEqual(['video_publish_failed']);
    expect(deps.mailFailed).toHaveBeenCalledTimes(1);
  });

  it('keeps the bytes a resumed slot claimed on its first attempt when the plan fails, for a retry', async () => {
    const claimed = readyUpload({ status: 'consumed', consumed_at: '2026-11-27T11:00:00.000Z' });
    const { deps, store } = build(vi.fn<PublishFn>(), {
      getVideoUpload: vi.fn(async () => claimed),
      personaBoundAccounts: vi.fn(async () => ({})),
    });
    await publishSlot(deps, makeSlot({ resumed: true, mediaClaimedAt: '2026-11-27T11:00:00.000Z' }));
    expect(store.removeStorageObject).not.toHaveBeenCalled();
    expect(store.retainSlotMedia).toHaveBeenCalledWith(SLOT_ID, NOW);
  });

  it('keeps a foreign claim and removes nothing on a first attempt when the plan fails', async () => {
    const { deps, store } = build(vi.fn<PublishFn>(), { personaBoundAccounts: vi.fn(async () => ({})) });
    await publishSlot(deps, makeSlot());
    expect(store.removeStorageObject).not.toHaveBeenCalled();
  });

  it('fails a slot with an invalid plan, such as a blank description, once', async () => {
    const { deps, store } = build(vi.fn<PublishFn>());
    await publishSlot(deps, makeSlot({ description: '   ' }));
    expect(store.updates[0]).toMatchObject({ status: 'failed', error: 'slot has no video description: the agent must send one' });
  });

  it('leaves the slot for a quick retry, and counts an attempt, when the binding read fails', async () => {
    const { deps, store, events } = build(vi.fn<PublishFn>(), {
      personaBoundAccounts: vi.fn(async () => {
        throw new Error('db down');
      }),
    });
    const published = await publishSlot(deps, makeSlot());
    expect(published).toBe(false);
    expect(store.updates).toEqual([{ publish_not_before: '2026-11-27T12:01:00.000Z', publish_attempts: 1 }]);
    expect(events).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith("[publisher] binding read failed, leaving the slot for the next tick", {
      slotId: SLOT_ID,
      attempts: 1,
      reason: 'db down',
    });
  });

  it('names the Mastodon account limits when loading them fails, retries, and exhausts retries', async () => {
    const { deps, store } = build(vi.fn<PublishFn>(), {
      mastodonTextLimits: vi.fn(async () => {
        throw new Error('db down');
      }),
    });
    const slot = makeSlot({
      schedule: makeSchedule({
        providers: ['mastodon'],
        accountIds: { ...emptyAccountIds(), mastodon: ['mastodon.social:1'] },
      }),
    });
    expect(await publishSlot(deps, slot)).toBe(false);
    expect(store.updates).toEqual([{ publish_not_before: '2026-11-27T12:01:00.000Z', publish_attempts: 1 }]);
    expect(logger.warn).toHaveBeenCalledWith(
      '[publisher] could not read the Mastodon account limits, leaving the slot for the next tick',
      { slotId: SLOT_ID, attempts: 1, reason: 'db down' },
    );

    await publishSlot(deps, makeSlot({ ...slot, attempts: 3 }));
    expect(store.updates.at(-1)).toMatchObject({
      status: 'failed',
      publish_attempts: 4,
      error: 'the Mastodon account limits could not be read after 3 retries: db down',
    });
  });

  it('fails the slot after the third binding retry instead of deferring it forever', async () => {
    const { deps, store } = build(vi.fn<PublishFn>(), {
      personaBoundAccounts: vi.fn(async () => {
        throw new Error('db down');
      }),
    });
    const deferredAttempts: number[] = [];
    for (const attempts of [0, 1, 2]) {
      const deferred = await publishSlot(deps, makeSlot({ attempts }));
      expect(deferred).toBe(false);
      deferredAttempts.push(store.updates.at(-1)!.publish_attempts as number);
    }
    expect(deferredAttempts).toEqual([1, 2, 3]);

    await publishSlot(deps, makeSlot({ attempts: 3 }));
    expect(store.updates.at(-1)).toMatchObject({
      status: 'failed',
      publish_attempts: 4,
      error: "the persona's bound accounts could not be read after 3 retries: db down",
    });
    expect(deps.mailFailed).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "the persona's bound accounts could not be read after 3 retries: db down" }),
    );
  });

  it('uses default limits when the account limits read fails instead of consuming publish attempts', async () => {
    const { deps, store } = build(publishedOk(), {
      accountPublishLimits: vi.fn(async () => {
        throw new Error('limits db down');
      }),
    });
    expect(await publishSlot(deps, makeSlot())).toBe(true);
    expect(store.updates.at(-1)).toMatchObject({ status: 'published' });
    expect(logger.warn).toHaveBeenCalledWith('[publisher] account limits read failed, using defaults', {
      slotId: SLOT_ID,
      reason: 'limits db down',
    });
  });

  it('fails the plan when an account limit rejects the copy', async () => {
    const { deps, store } = build(publishedOk(), {
      accountPublishLimits: vi.fn(async () => ({
        'youtube:yt-1': { maxTextChars: 4, maxImageBytes: 10, maxVideoBytes: 10 },
      })),
    });
    expect(await publishSlot(deps, makeSlot({ description: 'This description is over the limit' }))).toBe(false);
    expect(store.updates.at(-1)).toMatchObject({
      status: 'failed',
      error: 'youtube publish text exceeds the 4-character limit for account yt-1',
    });
  });

  it('publishes an upload slot whose stored media content type is null by reading the upload facts', async () => {
    const { deps, store } = build(publishedOk());
    expect(await publishSlot(deps, makeSlot({ mediaContentType: null }))).toBe(true);
    expect(store.getVideoUpload).toHaveBeenCalledWith(UPLOAD_ID);
    expect(store.updates.at(-1)).toMatchObject({ status: 'published' });
  });

  it('reads the upload row once per round, and again on the next round', async () => {
    const { deps, store } = build(publishedOk());
    expect(await publishSlot(deps, makeSlot())).toBe(true);
    expect(store.getVideoUpload).toHaveBeenCalledTimes(1);
    expect(store.claimVideoUpload).toHaveBeenCalledWith(UPLOAD_ID, NOW);

    await publishSlot(deps, makeSlot());
    expect(store.getVideoUpload).toHaveBeenCalledTimes(2);
  });

  it('fails a slot whose upload row is gone after a single read', async () => {
    const { deps, store } = build(publishedOk(), { getVideoUpload: vi.fn(async () => null) });
    expect(await publishSlot(deps, makeSlot())).toBe(false);
    expect(store.getVideoUpload).toHaveBeenCalledTimes(1);
    expect(store.updates.at(-1)).toMatchObject({ status: 'failed', error: `scheduled video upload not found (upload: ${UPLOAD_ID})` });
  });

  it('fails the plan when the upload facts exceed an account media limit', async () => {
    const { deps, store } = build(publishedOk(), {
      getVideoUpload: vi.fn(async () => readyUpload({ size_bytes: 101 })),
      accountPublishLimits: vi.fn(async () => ({
        'youtube:yt-1': { maxTextChars: null, maxImageBytes: 1024, maxVideoBytes: 100 },
      })),
    });
    expect(await publishSlot(deps, makeSlot())).toBe(false);
    expect(store.updates.at(-1)).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/^youtube publish video media exceeds the .* MB limit for account yt-1$/),
    });
    expect(store.openVideoUpload).not.toHaveBeenCalled();
  });

  it('fails the plan when an image slot upload facts exceed an account image limit', async () => {
    const { deps, store } = build(publishedOk(), {
      getVideoUpload: vi.fn(async () =>
        readyUpload({ declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg', size_bytes: 101 }),
      ),
      personaBoundAccounts: vi.fn(async () => ({ tumblr: ['blog-1'] })),
      accountPublishLimits: vi.fn(async () => ({
        'tumblr:blog-1': { maxTextChars: null, maxImageBytes: 100, maxVideoBytes: 1024 },
      })),
    });
    const slot = makeSlot({
      schedule: makeSchedule({
        providers: ['tumblr'],
        accountIds: { ...emptyAccountIds(), tumblr: ['blog-1'] },
      }),
      mediaKind: 'image',
      mediaRef: '22222222-2222-4222-8222-222222222222',
      mediaContentType: 'image/jpeg',
    });
    expect(await publishSlot(deps, slot)).toBe(false);
    expect(store.getVideoUpload).toHaveBeenCalledWith('22222222-2222-4222-8222-222222222222');
    expect(store.updates.at(-1)).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/image media exceeds/),
    });
  });

  it('fails permanently without querying when media_ref is a legacy storage path', async () => {
    const { deps, store } = build(publishedOk());
    expect(await publishSlot(deps, makeSlot({ mediaRef: 'review-demo/1.mp4' }))).toBe(false);
    expect(store.getVideoUpload).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('[publisher] slot media ref is not an upload id; upload facts skipped', {
      slotId: SLOT_ID,
      mediaRef: 'review-demo/1.mp4',
    });
    expect(store.updates.at(-1)).toMatchObject({ status: 'failed', error: 'scheduled video upload id is not valid (media: review-demo/1.mp4)' });
  });

  it('defers the slot for the next tick when the upload facts cannot be read', async () => {
    const getVideoUpload = vi
      .fn()
      .mockRejectedValueOnce(new Error('facts down'))
      .mockResolvedValue(readyUpload());
    const { deps, store, events } = build(publishedOk(), { getVideoUpload });
    expect(await publishSlot(deps, makeSlot())).toBe(false);
    expect(store.updates).toEqual([{ publish_not_before: '2026-11-27T12:01:00.000Z', publish_attempts: 1 }]);
    expect(events).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('[publisher] upload media facts read failed, leaving the slot for the next tick', {
      slotId: SLOT_ID,
      attempts: 1,
      reason: 'facts down',
    });
    expect(await publishSlot(deps, makeSlot({ attempts: 1 }))).toBe(true);
  });

  it('fails the slot after the third upload facts retry instead of deferring it forever', async () => {
    const { deps, store } = build(publishedOk(), {
      getVideoUpload: vi.fn(async () => {
        throw new Error('facts down');
      }),
    });
    await publishSlot(deps, makeSlot({ attempts: 3 }));
    expect(store.updates.at(-1)).toMatchObject({
      status: 'failed',
      publish_attempts: 4,
      error: 'the upload media facts could not be read after 3 retries: facts down',
    });
  });

  it('skips the binding read for a slot without a persona but still checks the plan', async () => {
    const slot = makeSlot({ schedule: makeSchedule({ personaId: null }) });
    const { deps, store } = build(publishedOk());
    expect(await publishSlot(deps, slot)).toBe(true);
    expect(store.personaBoundAccounts).not.toHaveBeenCalled();
  });

  it('fails a faceless slot with a blank description instead of publishing it', async () => {
    const slot = makeSlot({ description: '   ', schedule: makeSchedule({ personaId: null }) });
    const { deps, store } = build(vi.fn<PublishFn>());
    expect(await publishSlot(deps, slot)).toBe(false);
    expect(store.updates[0]).toMatchObject({
      status: 'failed',
      error: 'slot has no video description: the agent must send one',
    });
  });

  it('fails a youtube slot with no title instead of inventing one', async () => {
    const { deps, store } = build(vi.fn<PublishFn>());
    expect(await publishSlot(deps, makeSlot({ title: null }))).toBe(false);
    expect(store.updates[0]).toMatchObject({ status: 'failed', error: 'youtube publish requires a non-empty title' });
  });

  it('fails a slot without uploaded media', async () => {
    const { deps, store } = build(vi.fn<PublishFn>());
    await publishSlot(deps, makeSlot({ mediaKind: null }));
    expect(store.updates.at(-1)).toMatchObject({ status: 'failed', error: 'slot has no uploaded media' });
    expect(store.openVideoUpload).not.toHaveBeenCalled();
  });

  it('stops without publishing when the media cannot be resolved, leaving the lease in place', async () => {
    const publish = vi.fn<PublishFn>();
    const { deps, store } = build(publish, {
      openVideoUpload: vi.fn(async () => {
        throw new Error('storage 503');
      }),
    });
    expect(await publishSlot(deps, makeSlot())).toBe(false);
    expect(publish).not.toHaveBeenCalled();
    expect(store.updates).toEqual([]);
    expect(store.claimVideoUpload).not.toHaveBeenCalled();
  });

  it('releases the downloaded upload once the publish is over, even when it throws', async () => {
    const file = mediaFile();
    const { deps } = build(publishedOk(), { openVideoUpload: vi.fn(async () => file) });
    await publishSlot(deps, makeSlot());
    expect(file.release).toHaveBeenCalledTimes(1);

    const failing = mediaFile();
    const broken = build(publishedOk(), {
      openVideoUpload: vi.fn(async () => failing),
      updateSlot: vi.fn(async (_id: string, fields: Record<string, unknown>) => {
        if ('publish_outcomes' in fields) throw new Error('db down');
      }),
    });
    await expect(publishSlot(broken.deps, makeSlot())).rejects.toThrow('db down');
    expect(failing.release).toHaveBeenCalledTimes(1);
  });

  it('fails the slot once when the upload was already used', async () => {
    const { deps, store } = build(vi.fn<PublishFn>(), { claimVideoUpload: vi.fn(async () => null) });
    await publishSlot(deps, makeSlot());
    expect(store.updates.at(-1)).toMatchObject({ status: 'failed', error: 'scheduled video upload was already used' });
  });

  it('publishes an image slot from the uploads bucket and schedules its removal a day later', async () => {
    const ref = `scheduled-media/${USER_ID}/photo.jpg`;
    const slot = makeSlot({
      mediaKind: 'image',
      mediaRef: ref,
      mediaContentType: 'image/jpeg',
      schedule: makeSchedule({ providers: ['bluesky'], accountIds: { ...emptyAccountIds(), bluesky: ['bs-1'] } }),
    });
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'bs-1', success: true, postId: 'p' }]));
    const { deps, store } = build(publish, { personaBoundAccounts: vi.fn(async () => ({ bluesky: ['bs-1'] })) });
    expect(await publishSlot(deps, slot)).toBe(true);
    expect(store.downloadStorageObject).toHaveBeenCalledWith('uploads', ref);
    expect(store.removeStorageObject).not.toHaveBeenCalled();
    expect(store.updates.at(-1)).toMatchObject({
      media_expires_at: new Date(NOW.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    });
    expect(publish.mock.calls[0]![0].formData.get('video')).toBeInstanceOf(File);
  });

  it('sends the stored thumbnail to YouTube with the video', async () => {
    const publish = publishedOk();
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const downloads: string[] = [];
    const { deps } = build(publish, {
      getVideoUpload: vi.fn(async (id: string) =>
        id === 'thumb-1'
          ? readyUpload({ id, storage_path: `${USER_ID}/thumb-1.jpg`, declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' })
          : readyUpload(),
      ),
      openVideoUpload: vi.fn(async (path: string) => {
        downloads.push(path);
        return mediaFile(path.endsWith('.jpg') ? jpeg : MP4_BYTES);
      }),
    });
    await publishSlot(deps, makeSlot({ thumbnailUploadId: 'thumb-1' }));
    const thumbnail = vi.mocked(publish).mock.calls[0]![0].formData.get('thumbnail');
    expect(thumbnail).toBeInstanceOf(File);
    expect((thumbnail as File).type).toBe('image/jpeg');
    expect(downloads).toContain(`${USER_ID}/thumb-1.jpg`);
  });

  it('still publishes the video, with a warning on the account, when the thumbnail upload is gone', async () => {
    const publish = publishedOk();
    const { deps, store } = build(publish, {
      getVideoUpload: vi.fn(async (id: string) => (id === 'thumb-1' ? null : readyUpload())),
    });
    const published = await publishSlot(deps, makeSlot({ thumbnailUploadId: 'thumb-1' }));
    expect(published).toBe(true);
    expect(vi.mocked(publish).mock.calls[0]![0].formData.has('thumbnail')).toBe(false);
    const stored = store.updates.at(-1)!.publish_outcomes as Array<{ warnings?: string[] }>;
    expect(stored[0]!.warnings).toEqual(['THUMBNAIL_FAILED']);
  });

  describe('thumbnail retention', () => {
    const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const THUMBNAIL_PATH = `${USER_ID}/thumb-1.jpg`;

    function thumbnailStore(): Partial<PublisherStore> {
      return {
        getVideoUpload: vi.fn(async (id: string) =>
          id === 'thumb-1'
            ? readyUpload({ id, storage_path: THUMBNAIL_PATH, declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' })
            : readyUpload(),
        ),
        openVideoUpload: vi.fn(async (path: string) => mediaFile(path === THUMBNAIL_PATH ? JPEG : MP4_BYTES)),
      };
    }

    it('keeps the thumbnail until the post media is purged when every account published', async () => {
      const { deps, store } = build(publishedOk(), thumbnailStore());
      await publishSlot(deps, makeSlot({ thumbnailUploadId: 'thumb-1' }));
      expect(store.removeStorageObject).not.toHaveBeenCalled();
      expect(store.claimVideoUpload).toHaveBeenCalledWith('thumb-1', NOW);
      expect(store.updates.at(-1)).toMatchObject({
        media_expires_at: new Date(NOW.getTime() + 24 * 60 * 60 * 1000).toISOString(),
      });
      expect(store.retainSlotMedia).not.toHaveBeenCalled();
    });

    it('keeps the thumbnail with the video when one account failed, leaving it to retain_slot_media', async () => {
      const publish: PublishFn = vi.fn(async () =>
        completed([{ accountId: 'yt-1', success: true, videoUrl: 'https://yt/1' }, { accountId: 'bs-1', success: false, error: 'boom', errorCode: 'publish_rejected' }]),
      );
      const { deps, store } = build(publish, thumbnailStore());
      await publishSlot(deps, twoProvidersWithThumbnail());
      expect(store.removeStorageObject).not.toHaveBeenCalledWith('videos', THUMBNAIL_PATH);
      expect(store.claimVideoUpload).not.toHaveBeenCalledWith('thumb-1', expect.anything());
      expect(store.retainSlotMedia).toHaveBeenCalledWith(SLOT_ID, NOW);
    });

    function twoProvidersWithThumbnail() {
      return { ...twoProviders(), thumbnailUploadId: 'thumb-1' };
    }
  });

  it('mails the owner once when the video went live without its thumbnail', async () => {
    const publish: PublishFn = vi.fn(async () =>
      completed([{ accountId: 'yt-1', success: true, videoUrl: 'https://yt/1', warnings: ['THUMBNAIL_CHANNEL_UNVERIFIED'] }]),
    );
    const { deps } = build(publish);
    const published = await publishSlot(deps, makeSlot());
    expect(published).toBe(true);
    expect(deps.mailThumbnail).toHaveBeenCalledTimes(1);
    expect(deps.mailThumbnail).toHaveBeenCalledWith({
      userId: USER_ID,
      slotId: SLOT_ID,
      title: 'Porto in one minute',
      persona: 'Maya',
      notices: [{ provider: 'youtube', accountId: 'yt-1', code: 'THUMBNAIL_CHANNEL_UNVERIFIED' }],
    });
    expect(deps.mailPartial).not.toHaveBeenCalled();
    expect(deps.mailFailed).not.toHaveBeenCalled();
  });

  it('sends no thumbnail mail when the thumbnail was applied or the post has none', async () => {
    const { deps } = build(publishedOk());
    await publishSlot(deps, makeSlot());
    expect(deps.mailThumbnail).not.toHaveBeenCalled();
  });

  it('persists the outcomes, continues now and spends no attempt when the work budget runs out with accounts pending', async () => {
    let now = new Date(NOW);
    const publish = vi.fn<PublishFn>(async () => {
      now = new Date(now.getTime() + 240_000);
      return completed([{ accountId: 'bs-1', success: true, postId: 'p1' }]);
    });
    const { deps, store } = build(publish, {}, () => now);
    const published = await publishSlot({ ...deps, workBudgetMs: 240_000 }, twoProviders());

    expect(published).toBe(false);
    expect(vi.mocked(publish).mock.calls.map(([input]) => input.provider)).toEqual(['bluesky']);
    expect(store.updates.at(-1)).toMatchObject({
      status: 'publishing',
      publish_not_before: now.toISOString(),
      publish_attempts: 1,
    });
    const outcomes = store.updates.at(-1)!.publish_outcomes as Array<{ provider: string; status: string }>;
    expect(outcomes).toEqual([expect.objectContaining({ provider: 'bluesky', status: 'published' })]);
    expect(deps.mailFailed).not.toHaveBeenCalled();
  });

  it('gives every provider call one signal that ends at the invocation deadline', async () => {
    const signal = new AbortController().signal;
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => signal);
    try {
      const publish = publishedOk();
      const { deps } = build(publish);
      await publishSlot({ ...deps, workBudgetMs: WAKEUP_WORK_BUDGET_MS }, twoProviders());

      expect(timeout).toHaveBeenCalledWith(WAKEUP_CALL_DEADLINE_MS);
      expect(WAKEUP_CALL_DEADLINE_MS).toBe(270_000);
      expect(WAKEUP_WORK_BUDGET_MS).toBe(240_000);
      const signals = vi.mocked(publish).mock.calls.map(([input]) => input.waits?.signal);
      expect(signals).toEqual([signal, signal]);
    } finally {
      timeout.mockRestore();
    }
  });

  it('never re-publishes an account that already published when the slot continues', async () => {
    let now = new Date(NOW);
    const publish = vi.fn<PublishFn>(async (input) => {
      if (input.provider === 'bluesky') {
        now = new Date(now.getTime() + 240_000);
        return completed([{ accountId: 'bs-1', success: true, postId: 'p1' }]);
      }
      return completed([{ accountId: 'yt-1', success: true, videoUrl: 'https://yt/1' }]);
    });
    const { deps, store } = build(publish, {}, () => now);
    const slot = twoProviders();
    await publishSlot({ ...deps, workBudgetMs: 240_000 }, slot);
    const continued = store.updates.at(-1)!.publish_outcomes as never;

    const nextNow = new Date(now);
    const second = build(publish, {}, () => nextNow);
    await publishSlot({ ...second.deps, workBudgetMs: 240_000 }, { ...slot, outcomes: continued, resumed: true });

    expect(vi.mocked(publish).mock.calls.map(([input]) => input.provider)).toEqual(['bluesky', 'youtube']);
  });

  it('fails the accounts still pending after the twelfth continuation instead of setting a thirteenth alarm', async () => {
    let now = new Date(NOW);
    const publish = vi.fn<PublishFn>(async () => {
      now = new Date(now.getTime() + 240_000);
      return completed([{ accountId: 'bs-1', success: true, postId: 'p1' }]);
    });
    const continuations: number[] = [];
    for (let hops = 0; hops < 12; hops += 1) {
      const clocked = build(publish, {}, () => now);
      await publishSlot({ ...clocked.deps, workBudgetMs: 240_000 }, twoProviders({ dispatchHops: hops }));
      const last = clocked.store.updates.at(-1)!;
      expect(last).toMatchObject({ status: 'publishing', publish_not_before: now.toISOString() });
      continuations.push(hops);
    }
    expect(continuations).toHaveLength(12);

    const final = build(publish, {}, () => now);
    await publishSlot({ ...final.deps, workBudgetMs: 240_000 }, twoProviders({ dispatchHops: 12 }));
    expect(final.store.updates.at(-1)).toMatchObject({
      status: 'failed',
      error: DISPATCH_HOPS_EXHAUSTED_MESSAGE,
      publish_not_before: null,
    });
    expect(final.store.updates.some((update) => update.publish_not_before === now.toISOString())).toBe(false);
    const outcomes = final.store.updates.at(-1)!.publish_outcomes as Array<Record<string, unknown>>;
    expect(outcomes.some((outcome) => outcome.status === 'retrying')).toBe(false);
  });

  it('publishes a text-only Blogger slot without downloading or claiming any media', async () => {
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'blog-1', success: true, postId: 'p1', permalink: 'https://blog.example/p1' }]));
    const slot = makeSlot({
      title: 'Porto notes',
      description: '<p>Hello</p>',
      mediaKind: 'text',
      mediaRef: null,
      schedule: makeSchedule({ providers: ['blogger'], accountIds: { ...emptyAccountIds(), blogger: ['blog-1'] } }),
    });
    const { deps, store } = build(publish, { personaBoundAccounts: vi.fn(async () => ({ blogger: ['blog-1'] })) });
    expect(await publishSlot(deps, slot)).toBe(true);
    expect(store.openVideoUpload).not.toHaveBeenCalled();
    expect(store.downloadStorageObject).not.toHaveBeenCalled();
    expect(store.claimVideoUpload).not.toHaveBeenCalled();
    expect(store.removeStorageObject).not.toHaveBeenCalled();
    const input = publish.mock.calls[0]![0];
    expect(input.provider).toBe('blogger');
    const form = input.formData;
    expect(form.get('title')).toBe('Porto notes');
    expect(form.get('description')).toBe('<p>Hello</p>\n\nPublished with Post Engineer');
    expect(form.getAll('bloggerAccountIds')).toEqual(['blog-1']);
    expect(form.get('video')).toBeNull();
    expect(form.get('file')).toBeNull();
    expect(store.updates.at(-1)).toMatchObject({
      status: 'published',
      media_expires_at: new Date(NOW.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    });
  });

  it('sends the slot first comment through to the publish form', async () => {
    const publish = publishedOk();
    const { deps } = build(publish);
    await publishSlot(deps, makeSlot({ firstComment: 'Link in bio' }));
    expect(vi.mocked(publish).mock.calls[0]![0].formData.get('firstComment')).toBe('Link in bio');
  });

});

it('exhausted transient retries park the slot for one retry in 24 hours and mail the owner', async () => {
  const publish = vi.fn<PublishFn>(async () => rejected(503, 'transient', 'upstream busy'));
  const { deps, store, events } = build(publish);
  const prior = { ...blankOutcome('youtube', 'yt-1', `${UPLOAD_ID}.mp4`, 2), retryAt: NOW.toISOString() };
  const published = await publishSlot(deps, makeSlot({ attempts: 2, outcomes: [prior], resumed: true }));

  expect(published).toBe(false);
  const retryAt = new Date(NOW.getTime() + 24 * 60 * 60 * 1000).toISOString();
  expect(store.updates.at(-1)).toMatchObject({ status: 'publishing', publish_not_before: retryAt });
  const outcomes = store.updates.at(-1)!.publish_outcomes as Array<Record<string, unknown>>;
  expect(outcomes[0]).toMatchObject({ status: 'retrying', retryAt, nextEventAt: retryAt, dayRetryUsed: true });
  expect(
    dispatchAtOf({
      status: 'publishing',
      slotAt: new Date(NOW.getTime() + 72 * 60 * 60 * 1000).toISOString(),
      publishNotBefore: retryAt,
      outcomes,
    }),
  ).toEqual(new Date(retryAt));
  expect(deps.mailFailed).not.toHaveBeenCalled();
  expect(deps.mailRetrying).toHaveBeenCalledWith(
    expect.objectContaining({ userId: USER_ID, slotId: SLOT_ID, retryAt }),
  );
  expect(events.find(([name]) => name === 'video_publish_failed')?.[1]).toMatchObject({
    retryable: true,
    error_code: 'transient',
    failed_provider: 'youtube',
  });
});

it('a failure after the 24 hour retry fails for good and mails again', async () => {
  const publish = vi.fn<PublishFn>(async () => rejected(503, 'transient', 'upstream busy'));
  const { deps, store } = build(publish);
  const prior = {
    ...blankOutcome('youtube', 'yt-1', `${UPLOAD_ID}.mp4`, 2),
    retryAt: NOW.toISOString(),
    dayRetryUsed: true,
  };
  const published = await publishSlot(deps, makeSlot({ attempts: 3, outcomes: [prior], resumed: true }));

  expect(published).toBe(false);
  expect(store.updates.at(-1)).toMatchObject({ status: 'failed', publish_not_before: null });
  expect(deps.mailRetrying).not.toHaveBeenCalled();
  expect(deps.mailFailed).toHaveBeenCalledWith(expect.objectContaining({ slotId: SLOT_ID, attempt: 3 }));
});


it('an interrupted day-retry round keeps the marker so a resume never schedules a second 24 hour retry', async () => {
  const publish = vi.fn<PublishFn>(async () => rejected(503, 'transient', 'upstream busy'));
  const first = build(publish);
  const prior = {
    ...blankOutcome('youtube', 'yt-1', `${UPLOAD_ID}.mp4`, 2),
    retryAt: NOW.toISOString(),
    dayRetryUsed: true,
  };
  await publishSlot(first.deps, makeSlot({ attempts: 2, outcomes: [prior], resumed: true }));
  const persisted = first.store.updates.at(-1)!.publish_outcomes as Array<Record<string, unknown>>;
  expect(persisted[0]).toMatchObject({ status: 'failed', code: 'retries_exhausted', dayRetryUsed: true });

  const second = build(publish);
  const resumedOutcomes = loadOutcomes(JSON.parse(JSON.stringify(persisted)) as unknown);
  expect(resumedOutcomes[0]?.dayRetryUsed).toBe(true);
  await publishSlot(second.deps, makeSlot({ attempts: 3, outcomes: resumedOutcomes, resumed: true }));
  expect(second.store.updates.at(-1)).toMatchObject({ status: 'failed', publish_not_before: null });
  expect(second.deps.mailRetrying).not.toHaveBeenCalled();
  expect(second.deps.mailFailed).toHaveBeenCalledWith(expect.objectContaining({ slotId: SLOT_ID }));
});

it('mixed permanent and exhausted failures fail for good instead of promising a 24 hour retry', async () => {
  const publish = vi.fn<PublishFn>(async (input) =>
    input.provider === 'youtube'
      ? rejected(400, 'publish_rejected', 'bad media')
      : rejected(503, 'transient', 'upstream busy'),
  );
  const { deps, store } = build(publish);
  const priors = [
    { ...blankOutcome('youtube', 'yt-1', `${UPLOAD_ID}.mp4`, 2), retryAt: NOW.toISOString() },
    { ...blankOutcome('bluesky', 'bs-1', `${UPLOAD_ID}.mp4`, 2), retryAt: NOW.toISOString() },
  ];
  const published = await publishSlot(deps, twoProviders({ attempts: 2, outcomes: priors, resumed: true }));

  expect(published).toBe(false);
  expect(store.updates.at(-1)).toMatchObject({ status: 'failed', publish_not_before: null });
  expect(deps.mailRetrying).not.toHaveBeenCalled();
  expect(deps.mailFailed).toHaveBeenCalledWith(expect.objectContaining({ slotId: SLOT_ID }));
});

describe('provider response outcome detail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('drops whitespace-only provider detail and caps long detail at 300 characters', async () => {
    const whitespace = build(
      vi.fn<PublishFn>(async () =>
        completed([{ accountId: 'yt-1', success: false, error: 'rejected', errorCode: 'publish_rejected', detail: '   ' }]),
      ),
    );
    await publishSlot(whitespace.deps, makeSlot());
    const whitespaceOutcome = (whitespace.store.updates.at(-1)?.publish_outcomes as Array<Record<string, unknown>>)[0];
    expect(whitespaceOutcome).not.toHaveProperty('detail');

    const long = build(
      vi.fn<PublishFn>(async () =>
        completed([{ accountId: 'yt-1', success: false, error: 'rejected', errorCode: 'publish_rejected', detail: 'x'.repeat(450) }]),
      ),
    );
    await publishSlot(long.deps, makeSlot());
    const longOutcome = (long.store.updates.at(-1)?.publish_outcomes as Array<Record<string, unknown>>)[0];
    expect(typeof longOutcome?.detail).toBe('string');
    expect(String(longOutcome?.detail)).toHaveLength(300);
  });
});

describe('failSlotPermanently', () => {
  it('emits the failed event, scrubs the stored reason and mails the owner', async () => {
    const { deps, store, events } = build(vi.fn<PublishFn>());
    await failSlotPermanently(deps, makeSlot(), 'broke token=SECRET');
    expect(events).toEqual([['video_publish_failed', expect.objectContaining({ retryable: false, reason: 'broke token=[redacted]' })]]);
    expect(store.updates).toEqual([{ status: 'failed', error: 'broke token=[redacted]', publish_not_before: null }]);
    expect(deps.mailFailed).toHaveBeenCalledWith(expect.objectContaining({ reason: 'broke token=[redacted]', persona: 'Maya', failures: [] }));
  });

  it('skips the event for callers that already emitted it and stores the attempts and outcomes', async () => {
    const { deps, store, events } = build(vi.fn<PublishFn>());
    const outcome = { ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 2), status: 'failed', error: 'nope' };
    await failSlotPermanently(deps, makeSlot(), 'done', { attempts: 2, emitFailedEvent: false, outcomes: [outcome] });
    expect(events).toEqual([]);
    expect(store.updates[0]).toMatchObject({ publish_attempts: 2, publish_outcomes: [expect.objectContaining({ accountId: 'yt-1' })] });
    expect(deps.mailFailed).toHaveBeenCalledWith(expect.objectContaining({ failures: [{ provider: 'youtube', accountId: 'yt-1', reason: 'YouTube did not publish.', code: 'transient', requiresUser: false }] }));
  });

  it('keeps video_publish_started when a planned native upload never settles', async () => {
    const publish = vi.fn<PublishFn>(async () => rejected(500, 'transient', 'upload failed'));
    const { deps, events } = build(publish);
    const native: NativePublisherDeps = {
      adapter: () => ({
        network: 'youtube',
        canDeleteRemote: true,
        remoteUrl: () => 'https://www.youtube.com/watch?v=x',
        update: async () => ({ ok: true, value: { publishAt: new Date('2026-12-01T12:00:00.000Z') } }),
        remove: async () => ({ ok: true, value: { removed: true } }),
        read: async () => ({ ok: true, value: { status: 'scheduled', url: null } }),
      }) as NativeAdapter,
      accessUntil: async () => new Date('2027-01-01T00:00:00.000Z'),
      expireSlot: async () => undefined,
    };
    deps.native = native;
    const slot = makeSlot({ slotAt: '2026-12-01T12:00:00.000Z' });

    await publishSlot(deps, slot);

    expect(eventNames(events)).toContain('video_publish_started');
    expect(events[0]?.[1]).toMatchObject({ native: true, publishAt: '2026-12-01T12:00:00.000Z' });
    expect(eventNames(events)).not.toContain('video_native_scheduled');
  });

  it('emits video_native_scheduled only after the hand-off settles, and still records the attempt', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-1', success: true, videoId: 'vid-9', videoUrl: 'https://www.youtube.com/watch?v=vid-9' }]),
    );
    const { deps, events } = build(publish);
    deps.native = {
      adapter: () => ({
        network: 'youtube',
        canDeleteRemote: true,
        remoteUrl: () => 'https://www.youtube.com/watch?v=vid-9',
        update: async () => ({ ok: true, value: { publishAt: new Date('2026-12-01T12:00:00.000Z') } }),
        remove: async () => ({ ok: true, value: { removed: true } }),
        read: async () => ({ ok: true, value: { status: 'published', url: null } }),
      }) as NativeAdapter,
      accessUntil: async () => new Date('2027-01-01T00:00:00.000Z'),
      expireSlot: async () => undefined,
    };

    await publishSlot(deps, makeSlot({ slotAt: '2026-12-01T12:00:00.000Z' }));

    expect(eventNames(events)).toEqual(['video_publish_started', 'video_native_scheduled']);
    expect(events[1]?.[1]).toMatchObject({
      videoId: 'vid-9',
      remoteUrl: 'https://www.youtube.com/watch?v=vid-9',
      publishAt: '2026-12-01T12:00:00.000Z',
      privacy: 'public',
    });
  });

  it('never mails before the slot is stored as failed', async () => {
    const { deps } = build(vi.fn<PublishFn>(), {
      updateSlot: vi.fn(async () => {
        throw new Error('db down');
      }),
    });
    await expect(failSlotPermanently(deps, makeSlot(), 'x')).rejects.toThrow('db down');
    expect(deps.mailFailed).not.toHaveBeenCalled();
  });
});

describe('failedOutcomes', () => {
  it('keeps only failed outcomes and tolerates a missing list', () => {
    const failed = { ...blankOutcome('youtube', 'a', 'v', 1), status: 'failed', error: 'x' };
    const retrying = blankOutcome('youtube', 'b', 'v', 1);
    expect(failedOutcomes([failed, retrying])).toEqual([
      { provider: 'youtube', accountId: 'a', reason: 'YouTube did not publish.', code: 'transient', requiresUser: false },
    ]);
    expect(failedOutcomes(undefined)).toEqual([]);
    expect(failedOutcomes([{ ...failed, error: null }])[0]!.reason).toBe('YouTube did not publish.');
    expect(failedOutcomes([{ ...failed, code: null }])[0]).not.toHaveProperty('code');
    const noticed = { ...failed, code: 'upload_limit', notice: 'YouTube hit an upload limit.', error: 'HTTP 400: uploadLimitExceeded' };
    expect(failedOutcomes([noticed])[0]!.reason).toBe('YouTube hit an upload limit.');
  });

  it('uses the classified notice, never the remote error or detail, for an unavailable endpoint', () => {
    const failed: AccountOutcome = {
      ...blankOutcome('mastodon', 'mastodon.social:1', 'v', 1),
      status: 'failed',
      code: 'endpoint_unavailable',
      requiresUser: true,
      notice: null,
      error: 'HTTP 200 text/html token=sekrit123',
      detail: 'GET /api/v2/instance returned HTML <html>token=sekrit123</html>',
    };
    const [failure] = failedOutcomes([failed]);
    expect(failure).toEqual({
      provider: 'mastodon',
      accountId: 'mastodon.social:1',
      reason:
        'Mastodon did not publish because its API address is unavailable or refused publishing. ' +
        'Check the account instance URL or reconnect the account.',
      code: 'endpoint_unavailable',
      requiresUser: true,
    });
    expect(JSON.stringify(failure)).not.toContain('sekrit123');
    expect(JSON.stringify(failure)).not.toContain('<html>');
  });
});

describe('terminal publish failures become exceptions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('a partial publish reports the terminal provider as one exception', async () => {
    const publish = vi
      .fn<PublishFn>()
      .mockResolvedValueOnce(rejected(400, 'publish_rejected', 'bad media'))
      .mockResolvedValueOnce(completed([{ accountId: 'bs-1', success: true, postId: 'p1' }]));
    const { deps } = build(publish);
    await publishSlot(deps, twoProviders());

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      '[publisher] terminal publish failure',
      expect.objectContaining({ name: 'TerminalPublishFailure', message: 'terminal publish failure: youtube+publish_rejected' }),
      expect.objectContaining({ slotId: SLOT_ID, provider: 'youtube', error_code: 'publish_rejected', fingerprint: 'publish:youtube:publish_rejected' }),
    );
  });

  it('an intermediate retry stays a warning, never an exception', async () => {
    const publish = vi.fn<PublishFn>(async () => rejected(503, 'transient', 'upstream busy'));
    const { deps } = build(publish);
    await publishSlot(deps, makeSlot());

    expect(logger.error).not.toHaveBeenCalledWith('[publisher] terminal publish failure', expect.anything(), expect.anything());
    expect(logger.warn).toHaveBeenCalledWith('[publisher] provider publish rejected', expect.objectContaining({ provider: 'youtube' }));
  });

  it('exhausted retries parked for the 24 hour day retry report no exception yet', async () => {
    const publish = vi.fn<PublishFn>(async () => rejected(503, 'transient', 'upstream busy'));
    const { deps } = build(publish);
    const prior = { ...blankOutcome('youtube', 'yt-1', `${UPLOAD_ID}.mp4`, 2), retryAt: NOW.toISOString() };
    await publishSlot(deps, makeSlot({ attempts: 2, outcomes: [prior], resumed: true }));

    expect(logger.error).not.toHaveBeenCalledWith('[publisher] terminal publish failure', expect.anything(), expect.anything());
  });

  it('a failure after the day retry reports retries_exhausted as an exception', async () => {
    const publish = vi.fn<PublishFn>(async () => rejected(503, 'transient', 'upstream busy'));
    const { deps } = build(publish);
    const prior = {
      ...blankOutcome('youtube', 'yt-1', `${UPLOAD_ID}.mp4`, 2),
      retryAt: NOW.toISOString(),
      dayRetryUsed: true,
    };
    await publishSlot(deps, makeSlot({ attempts: 3, outcomes: [prior], resumed: true }));

    expect(logger.error).toHaveBeenCalledWith(
      '[publisher] terminal publish failure',
      expect.objectContaining({ message: 'terminal publish failure: youtube+retries_exhausted' }),
      expect.objectContaining({ provider: 'youtube', error_code: 'retries_exhausted' }),
    );
  });
});
