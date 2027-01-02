import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { logger } from '@/lib/logger';
import { ATTEMPT_LEASE_SECONDS, PUBLISH_CALL_TIMEOUT_MS, WAKEUP_CALL_DEADLINE_MS, WAKEUP_WORK_BUDGET_MS } from '@/lib/publisher/constants';
import {
  publishSlotAccounts,
  type PublishFn,
  type PublishWait,
  type SlotMedia,
} from '@/lib/publisher/publish-accounts';
import { blankOutcome } from '@/lib/publisher/outcomes';
import { mastodonIdempotencyKey } from '@/lib/mastodon';
import { MASTODON_DEFAULT_MAX_CHARACTERS, MASTODON_DEFAULT_URL_RESERVED } from '@/lib/mastodon-text';
import type { ResolvedThumbnail } from '@/lib/publisher/thumbnail';
import type { AccountOutcome, PublishSlot } from '@/lib/publisher/types';
import type { PublishContentResult } from '@/lib/upload/publish-content';
import { NOW, SLOT_ID, USER_ID, emptyAccountIds, makeSchedule, makeSlot } from './helpers';

const MEDIA: SlotMedia = { name: 'clip.mp4', bytes: new Uint8Array([1, 2, 3]), contentType: 'video/mp4' };

function completed(results: Array<Record<string, unknown>>): PublishContentResult {
  return { ok: true, response: { success: results.some((r) => r.success === true), results: results as never } };
}

function rejected(status: number, errorCode: string, error: string): PublishContentResult {
  return { ok: false, status, errorCode: errorCode as never, error, cause: new Error(error) };
}

function setup(slot: PublishSlot, publish: PublishFn, thumbnail?: ResolvedThumbnail, media: SlotMedia = MEDIA) {
  const persisted: Array<{ outcomes: AccountOutcome[]; fields: Record<string, unknown> }> = [];
  const mastodonIds = slot.schedule.providers.includes('mastodon') ? slot.schedule.accountIds.mastodon : [];
  const mastodonLimits = Object.fromEntries(
    mastodonIds.map((accountId) => [
      accountId,
      {
        maxCharacters: MASTODON_DEFAULT_MAX_CHARACTERS,
        charactersReservedPerUrl: MASTODON_DEFAULT_URL_RESERVED,
      },
    ]),
  );
  const run = () =>
    publishSlotAccounts({
      slot,
      media,
      thumbnail,
      title: 'Porto in one minute',
      description: 'A short guide',
      publish,
      persistOutcomes: async (outcomes, fields) => {
        persisted.push({ outcomes: JSON.parse(JSON.stringify(outcomes)), fields });
      },
      clock: () => NOW,
      logId: 'log-1',
      leaseSeconds: ATTEMPT_LEASE_SECONDS,
      ...(mastodonIds.length === 0 ? {} : { mastodonLimits }),
    });
  return { run, persisted };
}

function runWithWait(slot: PublishSlot, publish: PublishFn, wait: PublishWait) {
  const persisted: Array<{ outcomes: AccountOutcome[]; fields: Record<string, unknown> }> = [];
  const run = publishSlotAccounts({
    slot,
    media: MEDIA,
    title: 'Porto in one minute',
    description: 'A short guide',
    publish,
    persistOutcomes: async (outcomes, fields) => {
      persisted.push({ outcomes: JSON.parse(JSON.stringify(outcomes)), fields });
    },
    clock: () => NOW,
    logId: 'log-1',
    leaseSeconds: ATTEMPT_LEASE_SECONDS,
    wait,
  });
  return { run, persisted };
}

function invocationWait(signal: AbortSignal): PublishWait {
  return { signal, deadline: new Date(NOW.getTime() + WAKEUP_WORK_BUDGET_MS) };
}

function twoYoutubeAccounts(overrides: Partial<PublishSlot> = {}): PublishSlot {
  return makeSlot({
    schedule: makeSchedule({ accountIds: { ...emptyAccountIds(), youtube: ['yt-1', 'yt-2'] } }),
    ...overrides,
  });
}

describe('publishSlotAccounts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('publishes through the shared core with the slot scope key, the owner and the video part', async () => {
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-1', success: true, videoUrl: 'https://yt/1' }]));
    const { run } = setup(makeSlot(), publish);
    const result = await run();

    const input = publish.mock.calls[0]![0];
    expect(input.provider).toBe('youtube');
    expect(input.userId).toBe(USER_ID);
    expect(input.scopeKeyRaw).toBe(`slot:${SLOT_ID}:video:clip.mp4`);
    expect(input.formData.getAll('accountIds')).toEqual(['yt-1']);
    expect(input.formData.get('title')).toBe('Porto in one minute');
    const file = input.formData.get('video');
    expect(file).toBeInstanceOf(File);
    expect((file as File).name).toBe('clip.mp4');
    expect((file as File).type).toBe('video/mp4');
    expect(result.anyPublished).toBe(true);
    expect(result.publishedProviders).toEqual(['youtube']);
    expect(result.outcomes[0]).toMatchObject({ status: 'published', videoUrl: 'https://yt/1', attempts: 1 });
  });

  it('sends the instagram media under the file field', async () => {
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'ig-1', success: true, permalink: 'p' }]));
    const slot = makeSlot({
      schedule: makeSchedule({ providers: ['instagram'], accountIds: { ...emptyAccountIds(), instagram: ['ig-1'] } }),
    });
    await setup(slot, publish).run();
    const form = publish.mock.calls[0]![0].formData;
    expect(form.get('file')).toBeInstanceOf(File);
    expect(form.get('video')).toBeNull();
    expect(form.getAll('igAccountIds')).toEqual(['ig-1']);
  });

  it.each(['instagram', 'threads', 'facebook'] as const)(
    'sends %s by stored reference without any file bytes',
    async (provider) => {
      const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'a-1', success: true, permalink: 'p' }]));
      const slot = makeSlot({
        schedule: makeSchedule({ providers: [provider], accountIds: { ...emptyAccountIds(), [provider]: ['a-1'] } }),
      });
      const media: SlotMedia = {
        name: 'clip.mp4',
        bytes: null,
        contentType: 'video/mp4',
        storageRef: { bucket: 'videos', path: `${USER_ID}/direct-uploads/up-1.mp4` },
      };
      const result = await setup(slot, publish, undefined, media).run();
      const form = publish.mock.calls[0]![0].formData;
      expect(form.get('storedMediaPath')).toBe(`${USER_ID}/direct-uploads/up-1.mp4`);
      expect(form.get('storedMediaBucket')).toBe('videos');
      expect(form.get('storedMediaKind')).toBe('video');
      expect(form.get('file')).toBeNull();
      expect(form.get('video')).toBeNull();
      expect(result.anyPublished).toBe(true);
    },
  );

  it('fails fast when a byte provider has neither bytes nor a usable reference', async () => {
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-1', success: true, videoUrl: 'u' }]));
    const media: SlotMedia = { name: 'clip.mp4', bytes: null, contentType: 'video/mp4' };
    await expect(setup(makeSlot(), publish, undefined, media).run()).rejects.toThrow(
      'media bytes are required to publish to youtube',
    );
    expect(publish).not.toHaveBeenCalled();
  });

  it('still sends the file bytes to a byte provider even when a storage reference exists', async () => {
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-1', success: true, videoUrl: 'u' }]));
    const media: SlotMedia = {
      name: 'clip.mp4',
      bytes: new Uint8Array([1, 2, 3]),
      contentType: 'video/mp4',
      storageRef: { bucket: 'videos', path: `${USER_ID}/direct-uploads/up-1.mp4` },
    };
    await setup(makeSlot(), publish, undefined, media).run();
    const form = publish.mock.calls[0]![0].formData;
    expect(form.get('video')).toBeInstanceOf(File);
    expect(form.get('storedMediaPath')).toBeNull();
  });

  describe('thumbnail', () => {
    const THUMBNAIL: ResolvedThumbnail = {
      media: { name: 'thumbnail.jpg', bytes: new Uint8Array([0xff, 0xd8, 0xff]), contentType: 'image/jpeg' },
      unavailable: false,
    };

    function instagramSlot(): PublishSlot {
      return makeSlot({
        schedule: makeSchedule({ providers: ['instagram'], accountIds: { ...emptyAccountIds(), instagram: ['ig-1'] } }),
      });
    }

    it('sends the thumbnail file to YouTube next to the video', async () => {
      const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-1', success: true, videoUrl: 'u' }]));
      await setup(makeSlot(), publish, THUMBNAIL).run();
      const thumbnail = publish.mock.calls[0]![0].formData.get('thumbnail');
      expect(thumbnail).toBeInstanceOf(File);
      expect((thumbnail as File).name).toBe('thumbnail.jpg');
      expect((thumbnail as File).type).toBe('image/jpeg');
    });

    it('sends no thumbnail field without a thumbnail', async () => {
      const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-1', success: true, videoUrl: 'u' }]));
      await setup(makeSlot(), publish).run();
      expect(publish.mock.calls[0]![0].formData.has('thumbnail')).toBe(false);
    });

    it('keeps the thumbnail out of every other network form', async () => {
      const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'ig-1', success: true, permalink: 'p' }]));
      await setup(instagramSlot(), publish, THUMBNAIL).run();
      expect(publish.mock.calls[0]![0].formData.has('thumbnail')).toBe(false);
    });

    it('marks a published YouTube account with THUMBNAIL_FAILED when the thumbnail could not be loaded', async () => {
      const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-1', success: true, videoUrl: 'u', warnings: ['FIRST_COMMENT_FAILED'] }]));
      const result = await setup(makeSlot(), publish, { media: null, unavailable: true }).run();
      expect(publish.mock.calls[0]![0].formData.has('thumbnail')).toBe(false);
      expect(result.outcomes[0]).toMatchObject({ status: 'published', warnings: ['FIRST_COMMENT_FAILED', 'THUMBNAIL_FAILED'] });
    });

    it('does not warn another network about a thumbnail it never takes', async () => {
      const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'ig-1', success: true, permalink: 'p' }]));
      const result = await setup(instagramSlot(), publish, { media: null, unavailable: true }).run();
      expect(result.outcomes[0]!.warnings).toBeUndefined();
    });

    it('does not warn a failed YouTube account: the thumbnail did not decide the outcome', async () => {
      const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-1', success: false, error: 'quota', errorCode: 'quota_exceeded' }]));
      const result = await setup(makeSlot(), publish, { media: null, unavailable: true }).run();
      expect(result.outcomes[0]!.status).not.toBe('published');
      expect(result.outcomes[0]!.warnings).toBeUndefined();
    });
  });

  it('persists the lease and the attempt count before publishing and the outcome after', async () => {
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-1', success: true, videoUrl: 'u' }]));
    const { run, persisted } = setup(makeSlot(), publish);
    await run();
    expect(persisted[0]!.fields).toEqual({
      status: 'publishing',
      publish_attempts: 1,
      publish_not_before: '2026-11-27T12:30:00.000Z',
    });
    expect(persisted[0]!.outcomes[0]).toMatchObject({ status: 'retrying', attempts: 1 });
    expect(persisted.at(-1)!.outcomes[0]).toMatchObject({ status: 'published' });
    expect(persisted.at(-1)!.fields).toEqual({ publish_attempts: 1 });
  });

  it('a resumed slot does not republish the account that already succeeded', async () => {
    const published: AccountOutcome = { ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1), status: 'published', code: null, videoUrl: 'u' };
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-2', success: true, videoUrl: 'u2' }]));
    const result = await setup(twoYoutubeAccounts({ outcomes: [published], resumed: true }), publish).run();
    expect(publish.mock.calls[0]![0].formData.getAll('accountIds')).toEqual(['yt-2']);
    expect(result.outcomes.map((o) => [o.accountId, o.status])).toEqual([
      ['yt-1', 'published'],
      ['yt-2', 'published'],
    ]);
  });

  it('does not call the core at all when every account is terminal or waiting', async () => {
    const published: AccountOutcome = { ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1), status: 'published', code: null };
    const waiting: AccountOutcome = {
      ...blankOutcome('youtube', 'yt-2', 'clip.mp4', 1),
      retryAt: '2026-11-27T12:00:30.000Z',
    };
    const publish = vi.fn<PublishFn>();
    const result = await setup(twoYoutubeAccounts({ outcomes: [published, waiting] }), publish).run();
    expect(publish).not.toHaveBeenCalled();
    expect(result.anyRetrying).toBe(true);
    expect(result.failureReason).toBe('some accounts still retrying: youtube');
  });

  it('keeps the first account live when the second one has an unverified email, notifying once', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([
        { accountId: 'yt-1', success: true, videoUrl: 'u' },
        { accountId: 'yt-2', success: false, error: 'email', errorCode: 'email_not_verified' },
      ]),
    );
    const result = await setup(twoYoutubeAccounts(), publish).run();
    expect(result.anyPublished).toBe(true);
    expect(result.newUserNotices).toHaveLength(1);
    expect(result.newUserNotices[0]).toContain('verify the email on YouTube');
    expect(result.nonUserFailedProviders).toEqual([]);
    expect(result.failedProviders).toEqual(['youtube']);
  });

  it('does not notify again for an account that already needed the user', async () => {
    const already: AccountOutcome = {
      ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1),
      status: 'failed',
      code: 'token_expired',
      requiresUser: true,
      notice: 'reconnect',
    };
    const result = await setup(makeSlot({ outcomes: [already] }), vi.fn<PublishFn>()).run();
    expect(result.newUserNotices).toEqual([]);
  });

  it('three transient failures exhaust the account with the user sentence', async () => {
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-1', success: false, error: 'busy', errorCode: 'transient' }]));
    let slot = makeSlot();
    let result = await setup(slot, publish).run();
    expect(result.anyRetrying).toBe(true);
    expect(result.outcomes[0]).toMatchObject({ status: 'retrying', attempts: 1, retryAt: '2026-11-27T12:00:30.000Z' });

    slot = makeSlot({ outcomes: [{ ...result.outcomes[0]!, retryAt: '2026-11-27T11:00:00.000Z' }], resumed: true });
    result = await setup(slot, publish).run();
    expect(result.outcomes[0]).toMatchObject({ status: 'retrying', attempts: 2, retryAt: '2026-11-27T12:02:00.000Z' });

    slot = makeSlot({ outcomes: [{ ...result.outcomes[0]!, retryAt: '2026-11-27T11:00:00.000Z' }], resumed: true });
    result = await setup(slot, publish).run();
    expect(result.outcomes[0]).toMatchObject({ status: 'failed', code: 'retries_exhausted', requiresUser: true, attempts: 3 });
    expect(result.anyRetrying).toBe(false);
    expect(result.newUserNotices).toEqual(['YouTube did not publish after 3 attempts.']);
    expect(result.failureReason).toBe('all providers failed: youtube');
  });

  it('an in-progress result waits without spending an attempt, then replays the success', async () => {
    const publish = vi
      .fn<PublishFn>()
      .mockResolvedValueOnce(completed([{ accountId: 'yt-1', success: false, error: 'still going', errorCode: 'publish_in_progress' }]))
      .mockResolvedValueOnce(completed([{ accountId: 'yt-1', success: true, videoUrl: 'u' }]));
    let result = await setup(makeSlot(), publish).run();
    expect(result.outcomes[0]).toMatchObject({ status: 'retrying', code: 'publish_in_progress', attempts: 0, inProgressWaitSeconds: 60 });
    result = await setup(makeSlot({ outcomes: [{ ...result.outcomes[0]!, retryAt: '2026-11-27T11:00:00.000Z' }], resumed: true }), publish).run();
    expect(result.outcomes[0]).toMatchObject({ status: 'published', attempts: 1, inProgressWaitSeconds: 60 });
  });

  it('an in-progress wait past the cap parks the account as an unknown publish for the user', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-1', success: false, error: 'still going', errorCode: 'publish_in_progress' }]),
    );
    const previous: AccountOutcome = {
      ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1),
      code: 'publish_in_progress',
      retryAt: '2026-11-27T11:00:00.000Z',
      inProgressWaitSeconds: 1860,
    };
    const result = await setup(makeSlot({ outcomes: [previous], resumed: true }), publish).run();
    expect(result.outcomes[0]).toMatchObject({ status: 'failed', code: 'publish_unknown', requiresUser: true });
    expect(result.newUserNotices[0]).toContain('may already have published');
  });

  it('a provider call that hangs is aborted at the deadline and continues without spending an attempt', async () => {
    vi.useFakeTimers();
    try {
      const publish = vi.fn<PublishFn>(() => new Promise<PublishContentResult>(() => undefined));
      const { run, persisted } = runWithWait(makeSlot(), publish, invocationWait(AbortSignal.timeout(WAKEUP_CALL_DEADLINE_MS)));
      await vi.advanceTimersByTimeAsync(WAKEUP_CALL_DEADLINE_MS);
      const result = await run;

      expect(result.budgetExhausted).toBe(true);
      expect(result.outcomes[0]).toMatchObject({ status: 'retrying', attempts: 0, retryAt: NOW.toISOString() });
      expect(persisted.at(-1)!.fields).toMatchObject({ publish_attempts: 0 });
      expect(logger.warn).toHaveBeenCalledWith(
        '[publisher] the invocation deadline cut a provider call short; the account continues in the next hop',
        { slotId: SLOT_ID, provider: 'youtube' },
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('a provider call that hangs is aborted at the deadline and the account continues', async () => {
    const signals: AbortSignal[] = [];
    const publish = vi.fn<PublishFn>(
      (input) =>
        new Promise<PublishContentResult>((_resolve, reject) => {
          const signal = input.waits?.signal;
          if (signal === undefined) throw new Error('the provider call needs the invocation signal');
          signals.push(signal);
          signal.addEventListener('abort', () => reject(new Error('The operation was aborted')));
        }),
    );
    const { run, persisted } = runWithWait(
      makeSlot(),
      publish,
      { signal: AbortSignal.timeout(20), deadline: new Date(NOW.getTime() + WAKEUP_WORK_BUDGET_MS) },
    );
    const result = await run;

    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);
    expect(result.budgetExhausted).toBe(true);
    expect(result.outcomes[0]).toMatchObject({ status: 'retrying', attempts: 0, retryAt: NOW.toISOString() });
    expect(persisted.at(-1)!.fields).toMatchObject({ publish_attempts: 0 });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('a provider call aborted by the invocation signal does not spend an attempt', async () => {
    const controller = new AbortController();
    const publish = vi.fn<PublishFn>(
      (input) =>
        new Promise<PublishContentResult>((_resolve, reject) => {
          input.waits?.signal?.addEventListener('abort', () => reject(new Error('The operation was aborted')));
        }),
    );
    const { run } = runWithWait(makeSlot(), publish, invocationWait(controller.signal));
    await vi.waitFor(() => expect(publish).toHaveBeenCalled());
    controller.abort();
    const result = await run;

    expect(result.budgetExhausted).toBe(true);
    expect(result.outcomes[0]).toMatchObject({ status: 'retrying', attempts: 0, retryAt: NOW.toISOString() });
    expect(result.anyRetrying).toBe(true);
  });

  it('an account the invocation deadline cut off keeps its attempt and continues now', async () => {
    const controller = new AbortController();
    const publish = vi.fn<PublishFn>(async () => {
      controller.abort();
      return completed([
        { accountId: 'yt-1', success: true, videoUrl: 'https://yt/1' },
        { accountId: 'yt-2', success: false, error: 'The operation was aborted', errorCode: 'transient' },
      ]);
    });
    const { run } = runWithWait(twoYoutubeAccounts(), publish, invocationWait(controller.signal));
    const result = await run;

    expect(result.outcomes[0]).toMatchObject({ status: 'published' });
    expect(result.outcomes[1]).toMatchObject({ status: 'retrying', attempts: 0, retryAt: NOW.toISOString() });
    expect(result.anyRetrying).toBe(true);
  });

  it('an unlabeled rejection applies to every pending account', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: '', success: false, error: 'No video file was sent', errorCode: 'publish_rejected' }]),
    );
    const result = await setup(twoYoutubeAccounts(), publish).run();
    expect(result.outcomes.map((o) => [o.accountId, o.status, o.code])).toEqual([
      ['yt-1', 'failed', 'publish_rejected'],
      ['yt-2', 'failed', 'publish_rejected'],
    ]);
  });

  it('a core rejection fails every started account by its code and records a provider failure', async () => {
    const publish = vi.fn<PublishFn>(async () => rejected(401, 'disconnected', 'Account yt-1 not found'));
    const result = await setup(makeSlot(), publish).run();
    expect(result.outcomes[0]).toMatchObject({ status: 'failed', code: 'disconnected', requiresUser: true });
    expect(result.providerFailures).toEqual([{ provider: 'youtube', status: 401, message: '', code: 'disconnected', terminal: true, attempts: 1 }]);
    expect(result.firstError).toBe('Account yt-1 not found');
    expect(result.failureReason).toBe('all providers failed: youtube');
    expect(logger.warn).toHaveBeenCalledWith(
      '[publisher] provider publish rejected',
      expect.objectContaining({ slotId: SLOT_ID, provider: 'youtube', status: 401 }),
    );
  });

  it('uses a Retry-After from the provider result or rejection for the retry time', async () => {
    const reported = vi.fn<PublishFn>(async () =>
      completed([
        {
          accountId: 'yt-1',
          success: false,
          error: 'slow down',
          errorCode: 'upload_limit',
          retryAfterSeconds: 25200,
        },
      ]),
    );
    const fromResult = await setup(makeSlot(), reported).run();
    expect(fromResult.outcomes[0]).toMatchObject({
      status: 'retrying',
      code: 'upload_limit',
      retryAt: '2026-11-27T19:00:00.000Z',
    });

    const rejecting = vi.fn<PublishFn>(async () => ({
      ok: false,
      status: 503,
      errorCode: 'transient' as const,
      error: 'busy',
      cause: new Error('busy'),
      retryAfterSeconds: 600,
    }));
    const fromRejection = await setup(makeSlot(), rejecting).run();
    expect(fromRejection.outcomes[0]).toMatchObject({
      status: 'retrying',
      code: 'transient',
      retryAt: '2026-11-27T12:10:00.000Z',
    });
  });

  it('a transient core rejection retries', async () => {
    const publish = vi.fn<PublishFn>(async () => rejected(503, 'transient', 'upstream busy'));
    const result = await setup(makeSlot(), publish).run();
    expect(result.outcomes[0]).toMatchObject({ status: 'retrying', code: 'transient' });
    expect(result.anyRetrying).toBe(true);
  });

  it('a throwing core call is a transient failure with a provider failure and a logged error', async () => {
    const publish = vi.fn<PublishFn>(async () => {
      throw new Error('socket hang up');
    });
    const result = await setup(makeSlot(), publish).run();
    expect(result.outcomes[0]).toMatchObject({ status: 'retrying', code: 'transient' });
    expect(result.providerFailures).toEqual([{ provider: 'youtube', status: null, message: '', code: 'transient', terminal: false, attempts: 1 }]);
    expect(logger.error).toHaveBeenCalledWith('[publisher] publish call threw', expect.any(Error), {
      slotId: SLOT_ID,
      provider: 'youtube',
    });
  });

  it('a plan error rejects the accounts without being a provider failure', async () => {
    const publish = vi.fn<PublishFn>();
    const slot = makeSlot({
      schedule: makeSchedule({ providers: ['pinterest'], accountIds: { ...emptyAccountIds(), pinterest: ['pin-1'] }, pinterestBoardId: null }),
    });
    const result = await setup(slot, publish).run();
    expect(publish).not.toHaveBeenCalled();
    expect(result.outcomes[0]).toMatchObject({ status: 'failed', code: 'content_rejected' });
    expect(result.providerFailures).toEqual([]);
    expect(result.firstError).toBe('pinterest publish requires a board id');
  });

  it('a call that never settles times out as a transient failure', async () => {
    vi.useFakeTimers();
    try {
      const publish = vi.fn<PublishFn>(() => new Promise<PublishContentResult>(() => undefined));
      const pending = setup(makeSlot(), publish).run();
      await vi.advanceTimersByTimeAsync(PUBLISH_CALL_TIMEOUT_MS + 1);
      const result = await pending;
      expect(result.outcomes[0]).toMatchObject({ status: 'retrying', code: 'transient' });
      expect(result.providerFailures[0]).toMatchObject({ provider: 'youtube', status: 504, message: '', code: 'transient' });
      expect(result.firstError).toBe('publish timed out after 25 minutes');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a new account starts at attempt one, not at the slot counter', async () => {
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-2', success: true, videoUrl: 'u' }]));
    const first: AccountOutcome = { ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 3), status: 'failed', code: 'retries_exhausted' };
    const result = await setup(twoYoutubeAccounts({ outcomes: [first], attempts: 3 }), publish).run();
    expect(result.outcomes.find((o) => o.accountId === 'yt-2')!.attempts).toBe(1);
  });

  it('a legacy slot without outcomes keeps the slot counter', async () => {
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-1', success: false, error: 'x', errorCode: 'transient' }]));
    const result = await setup(makeSlot({ attempts: 1 }), publish).run();
    expect(result.outcomes[0]!.attempts).toBe(2);
  });

  it('a legacy outcome without attempts keeps the slot counter', async () => {
    const legacy: AccountOutcome = { ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 0), attempts: null, retryAt: '2026-11-27T11:00:00.000Z' };
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-1', success: false, error: 'x', errorCode: 'transient' }]));
    const result = await setup(makeSlot({ outcomes: [legacy], attempts: 2, resumed: true }), publish).run();
    expect(result.outcomes[0]!.attempts).toBe(3);
  });

  it('exhausts a retrying account that is already at the cap without calling the core', async () => {
    const atCap: AccountOutcome = { ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 3), retryAt: '2026-11-27T12:30:00.000Z' };
    const publish = vi.fn<PublishFn>();
    const result = await setup(makeSlot({ outcomes: [atCap], resumed: true }), publish).run();
    expect(publish).not.toHaveBeenCalled();
    expect(result.outcomes[0]).toMatchObject({ status: 'failed', code: 'retries_exhausted' });
  });

  it('names the retrying accounts in the reason of a partial publish', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([
        { accountId: 'yt-1', success: true, videoUrl: 'u' },
        { accountId: 'yt-2', success: false, error: 'busy', errorCode: 'transient' },
      ]),
    );
    const result = await setup(twoYoutubeAccounts(), publish).run();
    expect(result.failureReason).toBe('some accounts still retrying: youtube');
  });

  it('sends the first comment for a comment network only, and keeps the warning on the outcome', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-1', success: true, videoUrl: 'u', warnings: ['first_comment_failed'] }]),
    );
    const result = await setup(makeSlot({ firstComment: 'Link in bio' }), publish).run();
    expect(publish.mock.calls[0]![0].formData.get('firstComment')).toBe('Link in bio');
    expect(result.outcomes[0]!.warnings).toEqual(['first_comment_failed']);

    const fanvue = makeSlot({
      firstComment: 'Link in bio',
      schedule: makeSchedule({ providers: ['fanvue'], accountIds: { ...emptyAccountIds(), fanvue: ['fv-1'] } }),
    });
    const fanvuePublish = vi.fn<PublishFn>(async () => completed([{ accountId: 'fv-1', success: true, videoUrl: 'u' }]));
    await setup(fanvue, fanvuePublish).run();
    expect(fanvuePublish.mock.calls[0]![0].formData.has('firstComment')).toBe(false);
  });

  it('omits the first comment field when the slot has none', async () => {
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-1', success: true, videoUrl: 'u' }]));
    await setup(makeSlot(), publish).run();
    expect(publish.mock.calls[0]![0].formData.has('firstComment')).toBe(false);
  });

  it('one provider failing does not stop the next provider', async () => {
    const publish = vi
      .fn<PublishFn>()
      .mockResolvedValueOnce(rejected(400, 'publish_rejected', 'bad media'))
      .mockResolvedValueOnce(completed([{ accountId: 'bs-1', success: true, postId: 'p' }]));
    const slot = makeSlot({
      schedule: makeSchedule({
        providers: ['youtube', 'bluesky'],
        accountIds: { ...emptyAccountIds(), youtube: ['yt-1'], bluesky: ['bs-1'] },
      }),
    });
    const result = await setup(slot, publish).run();
    expect(publish).toHaveBeenCalledTimes(2);
    expect(result.publishedProviders).toEqual(['bluesky']);
    expect(result.failedProviders).toEqual(['youtube']);
    expect(result.nonUserFailedProviders).toEqual(['youtube']);
  });

  it('retries an upload limit later and does not republish an account that already succeeded', async () => {
    const limit = 'YouTube upload session failed (HTTP 400: uploadLimitExceeded: The user has exceeded the number of videos they may upload.)';
    const publish = vi.fn<PublishFn>(async () =>
      completed([
        { accountId: 'yt-1', success: true, videoUrl: 'https://yt/1' },
        { accountId: 'yt-2', success: false, error: limit, errorCode: 'upload_limit' },
      ]),
    );
    let result = await setup(twoYoutubeAccounts(), publish).run();
    expect(publish.mock.calls[0]![0].formData.getAll('accountIds')).toEqual(['yt-1', 'yt-2']);
    expect(result.outcomes.find((item) => item.accountId === 'yt-1')).toMatchObject({ status: 'published' });
    expect(result.outcomes.find((item) => item.accountId === 'yt-2')).toMatchObject({
      status: 'retrying',
      code: 'upload_limit',
      retryAt: '2026-11-27T18:00:00.000Z',
    });
    expect(result.failureReason).not.toContain('uploadLimitExceeded');
    expect(result.providerFailures).toEqual([
      { provider: 'youtube', status: null, message: '', code: 'upload_limit', terminal: false, attempts: 1 },
    ]);

    const again = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-2', success: false, error: limit, errorCode: 'upload_limit' }]),
    );
    const slot = twoYoutubeAccounts({
      outcomes: result.outcomes.map((item) =>
        item.accountId === 'yt-2' ? { ...item, retryAt: '2026-11-27T11:00:00.000Z' } : item,
      ),
      resumed: true,
    });
    result = await setup(slot, again).run();
    expect(again).toHaveBeenCalledTimes(1);
    expect(again.mock.calls[0]![0].formData.getAll('accountIds')).toEqual(['yt-2']);
    expect(result.outcomes.find((item) => item.accountId === 'yt-1')?.status).toBe('published');
    expect(result.outcomes.find((item) => item.accountId === 'yt-2')).toMatchObject({
      status: 'retrying',
      code: 'upload_limit',
      attempts: 2,
    });
  });

  it('uses a placeholder account for a schedule without accounts and fails it', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: '', success: false, error: 'At least one account ID is required', errorCode: 'publish_rejected' }]),
    );
    const slot = makeSlot({ schedule: makeSchedule({ personaId: null, accountIds: emptyAccountIds() }) });
    const result = await setup(slot, publish).run();
    expect(result.outcomes[0]).toMatchObject({ accountId: '', status: 'failed', code: 'content_rejected' });
  });

  it('keeps the local rejection detail on the outcome and the provider failure', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([
        {
          accountId: '',
          success: false,
          error: 'Image exceeds the Bluesky 1 MB limit',
          errorCode: 'content_rejected',
          detail: 'Image exceeds the Bluesky 1 MB limit',
        },
      ]),
    );
    const result = await setup(makeSlot(), publish).run();
    expect(result.outcomes[0]).toMatchObject({
      status: 'failed',
      code: 'content_rejected',
      requiresUser: true,
      detail: 'Image exceeds the Bluesky 1 MB limit',
    });
    expect(result.providerFailures[0]).toMatchObject({
      code: 'content_rejected',
      terminal: true,
      detail: 'Image exceeds the Bluesky 1 MB limit',
    });
  });

  it('keeps the rejection detail when the publish call itself is rejected', async () => {
    const publish = vi.fn<PublishFn>(async () => ({
      ok: false,
      status: 400,
      errorCode: 'content_rejected',
      error: 'Video title is required',
      detail: 'Video title is required',
      cause: new Error('Video title is required'),
    }) as PublishContentResult);
    const result = await setup(makeSlot(), publish).run();
    expect(result.outcomes[0]).toMatchObject({
      status: 'failed',
      code: 'content_rejected',
      detail: 'Video title is required',
    });
    expect(result.providerFailures[0]).toMatchObject({
      code: 'content_rejected',
      detail: 'Video title is required',
    });
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('publishSlotAccounts with a wake-up work budget', () => {
  const wait = () => ({ signal: new AbortController().signal, deadline: new Date(NOW.getTime() + 240_000) });
  const REMOTE = { id: 'container-1', checks: 1, firstCheckAt: NOW.toISOString() };
  const YT_STATE = {
    kind: 'youtube' as const,
    v: 1 as const,
    sessionUri: 'https://upload.example/session',
    offset: 8,
    total: 16,
    restarts: 0,
  };

  function run(slot: PublishSlot, publish: PublishFn) {
    const persisted: AccountOutcome[][] = [];
    const promise = publishSlotAccounts({
      slot,
      media: MEDIA,
      title: 't',
      description: 'd',
      publish,
      persistOutcomes: async (outcomes) => {
        persisted.push(JSON.parse(JSON.stringify(outcomes)));
      },
      clock: () => NOW,
      logId: 'log-1',
      leaseSeconds: ATTEMPT_LEASE_SECONDS,
      wait: wait(),
    });
    return { promise, persisted };
  }

  it('hands every handler the deadline, and the saved upload state of each account', async () => {
    const prior = { ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 2), uploadState: YT_STATE, retryAt: NOW.toISOString() };
    const slot = makeSlot({ outcomes: [prior], attempts: 2 });
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'yt-1', success: true, videoUrl: 'https://yt/1' }]));
    const { promise } = run(slot, publish);
    const result = await promise;

    const waits = publish.mock.calls[0]![0].waits!;
    expect(waits.hop!.states).toEqual({ 'yt-1': YT_STATE });
    expect(waits.hop?.deadline).toEqual(new Date(NOW.getTime() + 240_000));
    expect(result.outcomes[0]!.uploadState).toBeUndefined();
  });

  it('parks a processing container without spending an attempt, and resumes it from its id', async () => {
    const slot = makeSlot();
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-1', success: false, errorCode: 'publish_processing', error: 'Instagram container is still processing', pendingRemote: REMOTE }]),
    );
    const { promise } = run(slot, publish);
    const result = await promise;

    const [outcome] = result.outcomes;
    expect(outcome).toMatchObject({ status: 'retrying', code: 'publish_processing', attempts: 0, pendingRemote: REMOTE });
    expect(Date.parse(outcome!.retryAt!)).toBeGreaterThan(NOW.getTime());
    expect(result.anyRetrying).toBe(true);

    const resumed = makeSlot({ outcomes: [{ ...outcome!, retryAt: NOW.toISOString() }], attempts: 0 });
    const again = vi.fn<PublishFn>(async (input) => {
      expect(input.waits!.call!.resumeFor('yt-1')).toEqual(REMOTE);
      return completed([{ accountId: 'yt-1', success: true, videoUrl: 'https://yt/1' }]);
    });
    const second = await run(resumed, again).promise;
    expect(second.outcomes[0]).toMatchObject({ status: 'published' });
    expect(second.outcomes[0]!.pendingRemote).toBeUndefined();
  });

  it('keeps the partial upload when the deadline stops it, and does not count a failure', async () => {
    const publish = vi.fn<PublishFn>(async () => ({
      ok: true,
      response: { success: true, results: [], pending: [{ accountId: 'yt-1', state: YT_STATE, reason: 'deadline' }] },
    }));
    const { promise } = run(makeSlot(), publish);
    const result = await promise;

    expect(result.outcomes[0]).toMatchObject({ status: 'retrying', code: 'upload_pending', attempts: 0, uploadState: YT_STATE });
    expect(result.failedProviders).toEqual(['youtube']);
  });

  it('keeps the upload state on a failed attempt so the retry resumes instead of restarting', async () => {
    const publish = vi.fn<PublishFn>(async () => ({
      ok: true,
      response: {
        success: false,
        results: [{ accountId: 'yt-1', success: false, error: 'chunk upload stalled', errorCode: 'transient' }],
        pending: [{ accountId: 'yt-1', state: YT_STATE, reason: 'failed' }],
      },
    }));
    const result = await run(makeSlot(), publish).promise;

    expect(result.outcomes[0]).toMatchObject({ status: 'retrying', code: 'transient', attempts: 1, uploadState: YT_STATE });
  });

  it('remembers a created container before the handler returns', async () => {
    const publish = vi.fn<PublishFn>(async (input) => {
      await input.waits!.call!.remember('yt-1', REMOTE);
      return completed([{ accountId: 'yt-1', success: true, videoUrl: 'https://yt/1' }]);
    });
    const { promise, persisted } = run(makeSlot(), publish);
    await promise;

    expect(persisted.some((snapshot) => snapshot[0]?.pendingRemote?.id === 'container-1')).toBe(true);
  });
});

describe('publishSlotAccounts with Mastodon', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function mastodonSlot(overrides: Partial<PublishSlot> = {}): PublishSlot {
    return makeSlot({
      schedule: makeSchedule({
        providers: ['mastodon'],
        accountIds: { ...emptyAccountIds(), mastodon: ['mastodon.social:1', 'other.example:1'] },
      }),
      ...overrides,
    });
  }

  it('sends the caption, file, accounts and publishKey, and saves the deterministic idempotency key before the POST', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([
        { accountId: 'mastodon.social:1', success: true, permalink: 'https://mastodon.social/@a/1' },
        { accountId: 'other.example:1', success: true, permalink: 'https://other.example/@b/1' },
      ]),
    );
    const { run, persisted } = setup(mastodonSlot(), publish);
    const result = await run();

    const input = publish.mock.calls[0]![0];
    expect(input.provider).toBe('mastodon');
    expect(input.formData.get('caption')).toBe('A short guide\n\nPublished with Post Engineer');
    expect(input.formData.get('publishKey')).toBe(SLOT_ID);
    expect(input.formData.getAll('mastodonAccountIds')).toEqual(['mastodon.social:1', 'other.example:1']);
    expect(input.formData.get('file')).toBeInstanceOf(File);
    expect(input.formData.get('video')).toBeNull();
    expect(result.anyPublished).toBe(true);
    const firstKey = mastodonIdempotencyKey(SLOT_ID, 'mastodon.social:1');
    const secondKey = mastodonIdempotencyKey(SLOT_ID, 'other.example:1');
    expect(result.outcomes.map((item) => [item.accountId, item.idempotencyKey])).toEqual([
      ['mastodon.social:1', firstKey],
      ['other.example:1', secondKey],
    ]);
    expect(persisted[0]!.outcomes.map((item) => item.idempotencyKey)).toEqual([firstKey, secondKey]);
  });

  it('keeps the same idempotency key and publishKey across a retry', async () => {
    const key = mastodonIdempotencyKey(SLOT_ID, 'mastodon.social:1');
    const prior: AccountOutcome = {
      ...blankOutcome('mastodon', 'mastodon.social:1', 'clip.mp4', 1),
      status: 'retrying',
      code: 'transient',
      retryAt: '2026-11-27T11:00:00.000Z',
      detail: 'old detail',
      retryAfterSeconds: 30,
      idempotencyKey: key,
    };
    const slot = makeSlot({
      schedule: makeSchedule({
        providers: ['mastodon'],
        accountIds: { ...emptyAccountIds(), mastodon: ['mastodon.social:1'] },
      }),
      outcomes: [prior],
      attempts: 1,
      resumed: true,
    });
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'mastodon.social:1', success: true, permalink: 'https://mastodon.social/@a/1' }]),
    );
    const result = await setup(slot, publish).run();
    const input = publish.mock.calls[0]![0];
    expect(input.formData.get('publishKey')).toBe(SLOT_ID);
    expect(result.outcomes[0]).toMatchObject({
      status: 'published',
      idempotencyKey: key,
    });
    expect(result.outcomes[0]).not.toHaveProperty('detail');
    expect(result.outcomes[0]).not.toHaveProperty('retryAfterSeconds');
  });

  it('waits the capped provider Retry-After on an upload limit and scrubs the remote detail', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([
        {
          accountId: 'mastodon.social:1',
          success: false,
          error: 'HTTP 429 Too Many Requests token=SECRET123',
          errorCode: 'upload_limit',
          detail: 'Mastodon 429 retry-after token=SECRET123',
          retryAfterSeconds: 30 * 60 * 60,
        },
      ]),
    );
    const slot = makeSlot({
      schedule: makeSchedule({
        providers: ['mastodon'],
        accountIds: { ...emptyAccountIds(), mastodon: ['mastodon.social:1'] },
      }),
    });
    const result = await setup(slot, publish).run();
    expect(result.anyRetrying).toBe(true);
    expect(result.outcomes[0]).toMatchObject({
      status: 'retrying',
      code: 'upload_limit',
      retryAt: '2026-11-28T13:00:00.000Z',
      retryAfterSeconds: 30 * 60 * 60,
    });
    expect(result.outcomes[0]?.detail).not.toContain('SECRET123');
    expect(result.outcomes[0]?.error).not.toContain('SECRET123');
    expect(result.providerFailures).toEqual([
      expect.objectContaining({ provider: 'mastodon', code: 'upload_limit' }),
    ]);
    expect(result.providerFailures[0]?.detail).not.toContain('SECRET123');
  });

  it('scrubs the remote detail on a rejected publish before storing the provider failure', async () => {
    const publish = vi.fn<PublishFn>(async () => ({
      ok: false,
      status: 422,
      errorCode: 'content_rejected',
      error: 'HTTP 422 validation failed',
      cause: { detail: 'Mastodon 422 from https://user:pw@api.example.com/v1/statuses token=SECRET123' },
    }) as PublishContentResult);
    const slot = makeSlot({
      schedule: makeSchedule({
        providers: ['mastodon'],
        accountIds: { ...emptyAccountIds(), mastodon: ['mastodon.social:1'] },
      }),
    });
    const result = await setup(slot, publish).run();
    expect(result.providerFailures).toHaveLength(1);
    expect(result.providerFailures[0]?.detail).not.toContain('SECRET123');
    expect(result.providerFailures[0]?.detail).not.toContain('user:pw');
    expect(result.outcomes[0]?.detail).not.toContain('SECRET123');
  });

  it('scrubs the remote detail when the publish call throws before storing the provider failure', async () => {
    const failure = Object.assign(new Error('socket hang up token=SECRET123'), {
      detail: 'POST https://user:pw@api.example.com/v1/statuses token=SECRET123',
    });
    const publish = vi.fn<PublishFn>(async () => {
      throw failure;
    });
    const slot = makeSlot({
      schedule: makeSchedule({
        providers: ['mastodon'],
        accountIds: { ...emptyAccountIds(), mastodon: ['mastodon.social:1'] },
      }),
    });
    const result = await setup(slot, publish).run();
    expect(result.providerFailures).toHaveLength(1);
    expect(result.providerFailures[0]?.detail).not.toContain('SECRET123');
    expect(result.providerFailures[0]?.detail).not.toContain('user:pw');
    expect(result.outcomes[0]?.detail).not.toContain('SECRET123');
  });

  it('fails a 422 content rejection at once and keeps the localized user notice without leaking the remote body', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([
        {
          accountId: 'mastodon.social:1',
          success: false,
          error: 'HTTP 422 validation failed token=SECRET123',
          errorCode: 'content_rejected',
          detail: '422 The status is too long token=SECRET123',
        },
      ]),
    );
    const slot = makeSlot({
      schedule: makeSchedule({
        providers: ['mastodon'],
        accountIds: { ...emptyAccountIds(), mastodon: ['mastodon.social:1'] },
      }),
    });
    const result = await setup(slot, publish).run();
    expect(result.anyRetrying).toBe(false);
    expect(result.outcomes[0]).toMatchObject({ status: 'failed', code: 'content_rejected', requiresUser: true });
    expect(result.outcomes[0]?.notice).toContain('Only you can fix it');
    expect(result.outcomes[0]?.detail).not.toContain('SECRET123');
    expect(result.newUserNotices).toHaveLength(1);
    expect(result.failureReason).toBe('all providers failed: mastodon');
  });

  it('parks a timed-out status POST as publish_unknown and never retries it', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([
        {
          accountId: 'mastodon.social:1',
          success: false,
          error: 'Mastodon status request timed out token=SECRET123',
          errorCode: 'publish_unknown',
          detail: 'POST /api/v1/statuses timed out token=SECRET123',
        },
      ]),
    );
    const slot = makeSlot({
      schedule: makeSchedule({
        providers: ['mastodon'],
        accountIds: { ...emptyAccountIds(), mastodon: ['mastodon.social:1'] },
      }),
    });
    const result = await setup(slot, publish).run();
    expect(result.anyRetrying).toBe(false);
    expect(result.outcomes[0]).toMatchObject({
      status: 'failed',
      code: 'publish_unknown',
      requiresUser: true,
      retryAt: null,
      idempotencyKey: mastodonIdempotencyKey(SLOT_ID, 'mastodon.social:1'),
    });
    expect(result.outcomes[0]?.notice).toContain('may already have published');
    expect(result.outcomes[0]?.detail).not.toContain('SECRET123');
  });

  it('fails a 401 as a reconnect failure', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([
        {
          accountId: 'mastodon.social:1',
          success: false,
          error: 'HTTP 401 invalid token',
          errorCode: 'token_expired',
        },
      ]),
    );
    const slot = makeSlot({
      schedule: makeSchedule({
        providers: ['mastodon'],
        accountIds: { ...emptyAccountIds(), mastodon: ['mastodon.social:1'] },
      }),
    });
    const result = await setup(slot, publish).run();
    expect(result.outcomes[0]).toMatchObject({
      status: 'failed',
      code: 'token_expired',
      requiresUser: true,
    });
    expect(result.outcomes[0]?.notice).toContain('reconnect Mastodon');
    expect(result.newUserNotices).toHaveLength(1);
  });

  it('rejects copy over the account limit before any provider POST', async () => {
    const publish = vi.fn<PublishFn>();
    const result = await publishSlotAccounts({
      slot: makeSlot({
        description: 'x'.repeat(501),
        schedule: makeSchedule({
          providers: ['mastodon'],
          accountIds: { ...emptyAccountIds(), mastodon: ['mastodon.social:1'] },
        }),
      }),
      media: MEDIA,
      title: 'Porto in one minute',
      description: 'x'.repeat(501),
      publish,
      persistOutcomes: async () => undefined,
      clock: () => NOW,
      logId: 'log-1',
      leaseSeconds: ATTEMPT_LEASE_SECONDS,
      mastodonLimits: {
        'mastodon.social:1': { maxCharacters: 500, charactersReservedPerUrl: 23 },
      },
    });
    expect(publish).not.toHaveBeenCalled();
    expect(result.outcomes[0]).toMatchObject({
      status: 'failed',
      code: 'content_rejected',
      requiresUser: true,
      idempotencyKey: mastodonIdempotencyKey(SLOT_ID, 'mastodon.social:1'),
    });
    expect(result.outcomes[0]?.error).toContain('500-character limit');
  });

  it('allows copy up to the instance limit supplied by the caller', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'mastodon.social:1', success: true, permalink: 'https://mastodon.social/@a/1' }]),
    );
    const result = await publishSlotAccounts({
      slot: makeSlot({
        description: 'x'.repeat(600),
        schedule: makeSchedule({
          providers: ['mastodon'],
          accountIds: { ...emptyAccountIds(), mastodon: ['mastodon.social:1'] },
        }),
      }),
      media: MEDIA,
      title: 'Porto in one minute',
      description: 'x'.repeat(600),
      publish,
      persistOutcomes: async () => undefined,
      clock: () => NOW,
      logId: 'log-1',
      leaseSeconds: ATTEMPT_LEASE_SECONDS,
      mastodonLimits: { 'mastodon.social:1': { maxCharacters: 800, charactersReservedPerUrl: 23 } },
    });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(result.anyPublished).toBe(true);
  });
});
