import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import type { NativeAdapter } from '@/lib/native/adapter';
import { ATTEMPT_LEASE_SECONDS } from '@/lib/publisher/constants';
import { blankOutcome } from '@/lib/publisher/outcomes';
import { publishSlotAccounts, type PublishFn, type SlotMedia } from '@/lib/publisher/publish-accounts';
import type { NativePublisherDeps } from '@/lib/publisher/native-deps';
import type { AccountOutcome, PublishSlot } from '@/lib/publisher/types';
import type { PublishContentResult } from '@/lib/upload/publish-content';
import { NOW, USER_ID, emptyAccountIds, makeSchedule, makeSlot } from './helpers';
import { dispatchAtOf } from './migration-131-dispatch-at';

const SLOT_AT = new Date('2026-11-30T18:00:00.000Z');
const ACCESS_CHECK_AT = new Date('2026-11-30T17:45:00.000Z');
const MEDIA: SlotMedia = { name: 'clip.mp4', bytes: new Uint8Array([1, 2, 3]), contentType: 'video/mp4' };

function completed(results: Array<Record<string, unknown>>): PublishContentResult {
  return { ok: true, response: { success: results.some((r) => r.success === true), results: results as never } };
}

function adapterStub(): NativeAdapter {
  return {
    network: 'youtube',
    canDeleteRemote: true,
    remoteUrl: (target) => 'https://example.test/' + target.remoteId,
    update: vi.fn<NativeAdapter['update']>(async () => ({ ok: true, value: { publishAt: SLOT_AT } })),
    remove: vi.fn<NativeAdapter['remove']>(async () => ({ ok: true, value: { removed: true } })),
    read: vi.fn<NativeAdapter['read']>(async () => ({ ok: true, value: { status: 'published', url: null } })),
  };
}

function nativeDeps(): NativePublisherDeps {
  const adapter = adapterStub();
  return {
    adapter: () => adapter,
    accessUntil: async () => new Date('2027-01-01T00:00:00.000Z'),
    expireSlot: vi.fn(async () => undefined),
  };
}

function slotFor(provider: 'youtube' | 'facebook' | 'fanvue', accountIds: string[], overrides: Partial<PublishSlot> = {}): PublishSlot {
  return makeSlot({
    slotAt: SLOT_AT.toISOString(),
    schedule: makeSchedule({ providers: [provider], accountIds: { ...emptyAccountIds(), [provider]: accountIds } }),
    ...overrides,
  });
}

function setup(slot: PublishSlot, publish: PublishFn, media: SlotMedia = MEDIA, native: NativePublisherDeps | null = nativeDeps()) {
  const persisted: Array<{ outcomes: AccountOutcome[]; fields: Record<string, unknown> }> = [];
  const run = () =>
    publishSlotAccounts({
      slot,
      media,
      title: 'Porto in one minute',
      description: 'A short guide',
      publish,
      persistOutcomes: async (outcomes, fields) => {
        persisted.push({ outcomes: JSON.parse(JSON.stringify(outcomes)), fields });
      },
      clock: () => NOW,
      logId: 'log-1',
      leaseSeconds: ATTEMPT_LEASE_SECONDS,
      ...(native === null ? {} : { native }),
    });
  return { run, persisted };
}

describe('the native upload step', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uploads a YouTube video with the publish time and stores the scheduled state', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-1', success: true, videoId: 'vid-9', videoUrl: 'https://www.youtube.com/watch?v=vid-9' }]),
    );
    const slot = slotFor('youtube', ['yt-1']);
    const result = await setup(slot, publish).run();

    expect(publish.mock.calls[0]![0].formData.get('publishAt')).toBe(SLOT_AT.toISOString());
    expect(result.outcomes[0]).toMatchObject({
      status: 'scheduled',
      native: {
        network: 'youtube',
        remoteId: 'vid-9',
        publishAt: SLOT_AT.toISOString(),
        syncedVersion: 1,
        status: 'scheduled',
        remoteUrl: 'https://www.youtube.com/watch?v=vid-9',
      },
      nextEventAt: ACCESS_CHECK_AT.toISOString(),
    });
    expect(result.anyPublished).toBe(false);
    expect(result.anyRetrying).toBe(false);
    expect(result.outcomes[0]?.native).toMatchObject({ privacy: 'public' });
  });

  it('stores the first comment for later and emits the native hand-off', async () => {
    const events: Array<[string, Record<string, unknown>]> = [];
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-1', success: true, videoId: 'vid-9', videoUrl: 'https://www.youtube.com/watch?v=vid-9' }]),
    );
    const slot = slotFor('youtube', ['yt-1'], { firstComment: 'Link in bio' });
    const persisted: Array<{ outcomes: AccountOutcome[] }> = [];
    await publishSlotAccounts({
      slot,
      media: MEDIA,
      title: 'Porto in one minute',
      description: 'A short guide',
      publish,
      persistOutcomes: async (outcomes) => {
        persisted.push({ outcomes: JSON.parse(JSON.stringify(outcomes)) });
      },
      clock: () => NOW,
      logId: 'log-1',
      leaseSeconds: ATTEMPT_LEASE_SECONDS,
      native: nativeDeps(),
      track: (event, properties) => {
        events.push([event, properties]);
      },
    });
    expect(events.map(([name]) => name)).toEqual(['video_native_scheduled']);
    expect(events[0]?.[1]).toMatchObject({
      videoId: 'vid-9',
      remoteUrl: 'https://www.youtube.com/watch?v=vid-9',
      publishAt: SLOT_AT.toISOString(),
      privacy: 'public',
    });
    expect(persisted.at(-1)?.outcomes[0]).toMatchObject({
      pendingFirstComment: 'Link in bio',
      firstCommentState: 'pending',
    });
  });

  it('does not hand a private or unlisted YouTube video to publishAt', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-1', success: true, videoId: 'vid-9', videoUrl: 'https://www.youtube.com/watch?v=vid-9' }]),
    );
    for (const privacy of ['private', 'unlisted'] as const) {
      const result = await setup(slotFor('youtube', ['yt-1'], { youtubePrivacy: privacy }), publish).run();
      expect(publish).not.toHaveBeenCalled();
      expect(result.outcomes).toEqual([]);
    }
  });

  it('holds a public YouTube video on the site until its slot time when scheduleMode is site', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-1', success: true, videoId: 'vid-9', videoUrl: 'https://www.youtube.com/watch?v=vid-9' }]),
    );
    const held = await setup(slotFor('youtube', ['yt-1'], { scheduleMode: 'site', youtubePrivacy: 'public' }), publish).run();
    expect(publish).not.toHaveBeenCalled();
    expect(held.outcomes).toEqual([]);

    const due = await setup(
      slotFor('youtube', ['yt-1'], { scheduleMode: 'site', youtubePrivacy: 'public', slotAt: NOW.toISOString(), firstComment: 'Link in bio' }),
      publish,
    ).run();
    expect(publish.mock.calls[0]![0].formData.get('publishAt')).toBeNull();
    expect(publish.mock.calls[0]![0].formData.get('firstComment')).toBe('Link in bio');
    expect(due.outcomes[0]).toMatchObject({ status: 'published', videoUrl: 'https://www.youtube.com/watch?v=vid-9' });
    expect(due.outcomes[0]?.native).toBeUndefined();
  });

  it('schedules a Facebook video through the stored reference and stores the post id', async () => {
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'fb-1', success: true, postId: '1_2' }]));
    const slot = slotFor('facebook', ['fb-1']);
    const media: SlotMedia = {
      name: 'clip.mp4',
      bytes: null,
      contentType: 'video/mp4',
      storageRef: { bucket: 'videos', path: `${USER_ID}/clip.mp4` },
    };
    const result = await setup(slot, publish, media).run();

    const form = publish.mock.calls[0]![0].formData;
    expect(form.get('publishAt')).toBe(SLOT_AT.toISOString());
    expect(form.get('storedMediaPath')).toBe(`${USER_ID}/clip.mp4`);
    expect(result.outcomes[0]?.native).toMatchObject({ network: 'facebook', remoteId: '1_2', status: 'scheduled' });
  });

  it('schedules a Fanvue post with the publish time', async () => {
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'fv-1', success: true, postId: 'post-1' }]));
    const result = await setup(slotFor('fanvue', ['fv-1']), publish).run();

    expect(publish.mock.calls[0]![0].formData.get('publishAt')).toBe(SLOT_AT.toISOString());
    expect(result.outcomes[0]?.native).toMatchObject({ network: 'fanvue', remoteId: 'post-1', status: 'scheduled' });
  });

  it('keeps a Facebook photo on the alarm and publishes it at its own time', async () => {
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'fb-1', success: true, postId: '1_2' }]));
    const slot = slotFor('facebook', ['fb-1'], { mediaKind: 'image', slotAt: NOW.toISOString() });
    const result = await setup(slot, publish).run();

    expect(publish.mock.calls[0]![0].formData.get('publishAt')).toBeNull();
    expect(result.outcomes[0]).toMatchObject({ status: 'published', postId: '1_2' });
    expect(result.outcomes[0]?.native).toBeUndefined();
  });

  it('keeps a Facebook video more than six months ahead on the alarm', async () => {
    const publish = vi.fn<PublishFn>(async () => completed([{ accountId: 'fb-1', success: true, postId: '1_2' }]));
    const slot = slotFor('facebook', ['fb-1'], { slotAt: '2027-08-01T12:00:00.000Z' });
    const result = await setup(slot, publish).run();

    expect(publish).not.toHaveBeenCalled();
    expect(result.outcomes[0]?.native).toBeUndefined();
  });

  it('publishes through the alarm when no native wiring is given', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-1', success: true, videoId: 'vid-9', videoUrl: 'https://www.youtube.com/watch?v=vid-9' }]),
    );
    const slot = slotFor('youtube', ['yt-1'], { slotAt: NOW.toISOString() });
    const result = await setup(slot, publish, MEDIA, null).run();

    expect(publish.mock.calls[0]![0].formData.get('publishAt')).toBeNull();
    expect(result.outcomes[0]).toMatchObject({ status: 'published', videoUrl: 'https://www.youtube.com/watch?v=vid-9' });
  });

  it('wakes a native-only post at its access check instead of its publish time', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-1', success: true, videoId: 'vid-9', videoUrl: 'https://www.youtube.com/watch?v=vid-9' }]),
    );
    const result = await setup(slotFor('youtube', ['yt-1']), publish).run();

    const at = dispatchAtOf({
      status: 'publishing',
      slotAt: SLOT_AT.toISOString(),
      publishNotBefore: null,
      outcomes: result.outcomes,
    });

    expect(at).toEqual(ACCESS_CHECK_AT);
  });

  it('does not upload the same account twice on a repeated fire', async () => {
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-1', success: true, videoId: 'vid-9', videoUrl: 'https://www.youtube.com/watch?v=vid-9' }]),
    );
    const slot = slotFor('youtube', ['yt-1']);
    const fixture = setup(slot, publish);
    const first = await fixture.run();
    await setup({ ...slot, outcomes: first.outcomes }, publish).run();

    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('retries a YouTube upload at the original slot time and does not resend an account that already succeeded', async () => {
    const slotAt = new Date(NOW.getTime() + 5 * 60 * 1000);
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-2', success: true, videoId: 'vid-2', videoUrl: 'https://www.youtube.com/watch?v=vid-2' }]),
    );
    const done = {
      ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1),
      status: 'published',
      code: null,
      videoUrl: 'https://www.youtube.com/watch?v=vid-1',
    };
    const waiting = {
      ...blankOutcome('youtube', 'yt-2', 'clip.mp4', 1),
      status: 'retrying',
      code: 'upload_limit',
      retryAt: '2026-11-27T11:00:00.000Z',
    };
    const slot = slotFor('youtube', ['yt-1', 'yt-2'], { slotAt: slotAt.toISOString(), outcomes: [done, waiting] });
    const fixture = setup(slot, publish);
    const result = await fixture.run();

    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0]![0].formData.getAll('accountIds')).toEqual(['yt-2']);
    expect(publish.mock.calls[0]![0].formData.get('publishAt')).toBe(slotAt.toISOString());
    expect(slot.slotAt).toBe(slotAt.toISOString());
    expect(fixture.persisted.every((entry) => !('slot_at' in entry.fields))).toBe(true);
    expect(result.outcomes.find((item) => item.accountId === 'yt-1')).toMatchObject({ status: 'published' });
    expect(result.outcomes.find((item) => item.accountId === 'yt-2')?.native).toMatchObject({
      publishAt: slotAt.toISOString(),
      status: 'scheduled',
    });
  });

  it('publishes a YouTube retry immediately and marks it late once the slot time has passed', async () => {
    const slotAt = new Date(NOW.getTime() - 60 * 60 * 1000);
    const publish = vi.fn<PublishFn>(async () =>
      completed([{ accountId: 'yt-2', success: true, videoId: 'vid-2', videoUrl: 'https://www.youtube.com/watch?v=vid-2' }]),
    );
    const done = {
      ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1),
      status: 'published',
      code: null,
      videoUrl: 'https://www.youtube.com/watch?v=vid-1',
    };
    const waiting = {
      ...blankOutcome('youtube', 'yt-2', 'clip.mp4', 1),
      status: 'retrying',
      code: 'upload_limit',
      retryAt: '2026-11-27T11:00:00.000Z',
    };
    const slot = slotFor('youtube', ['yt-1', 'yt-2'], { slotAt: slotAt.toISOString(), outcomes: [done, waiting] });
    const result = await setup(slot, publish).run();

    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0]![0].formData.getAll('accountIds')).toEqual(['yt-2']);
    expect(publish.mock.calls[0]![0].formData.get('publishAt')).toBeNull();
    expect(slot.slotAt).toBe(slotAt.toISOString());
    expect(result.outcomes.find((item) => item.accountId === 'yt-2')).toMatchObject({
      status: 'published',
      warnings: ['published_late'],
    });
    expect(result.outcomes.find((item) => item.accountId === 'yt-2')?.notice).toContain('after the scheduled time');
  });
});
