import { describe, expect, it } from 'vitest';
import { attemptsOf, loadOutcomes, parseClaimedSlot } from '@/lib/publisher/types';

const SCHEDULE = {
  id: 'sch-1',
  user_id: 'user-1',
  persona_id: 'per-1',
  providers: ['youtube', 'threads'],
  youtube_account_ids: ['yt-1', ''],
  threads_account_ids: ['th-1'],
  pinterest_board_id: 'board',
  personas: { name: 'Maya', ai_label: true },
};

describe('parseClaimedSlot thumbnail', () => {
  it('reads the thumbnail upload id of the slot row', () => {
    const slot = parseClaimedSlot({ id: 's', thumbnail_upload_id: '33333333-3333-4333-8333-333333333333', schedules: SCHEDULE });
    expect(slot.thumbnailUploadId).toBe('33333333-3333-4333-8333-333333333333');
  });

  it('leaves it out for a null or blank thumbnail column', () => {
    expect(parseClaimedSlot({ id: 's', thumbnail_upload_id: null, schedules: SCHEDULE })).not.toHaveProperty('thumbnailUploadId');
    expect(parseClaimedSlot({ id: 's', thumbnail_upload_id: '', schedules: SCHEDULE })).not.toHaveProperty('thumbnailUploadId');
  });
});

describe('parseClaimedSlot schedule mode', () => {
  it('reads schedule_mode from the claimed row', () => {
    expect(parseClaimedSlot({ id: 's', schedule_mode: 'site', schedules: SCHEDULE }).scheduleMode).toBe('site');
    expect(parseClaimedSlot({ id: 's', schedule_mode: 'native', schedules: SCHEDULE }).scheduleMode).toBe('native');
  });

  it('leaves it out for an unknown value', () => {
    expect(parseClaimedSlot({ id: 's', schedule_mode: 'later', schedules: SCHEDULE })).not.toHaveProperty('scheduleMode');
  });
});

describe('parseClaimedSlot dispatch hops', () => {
  it('reads how many hops the attempt already took', () => {
    expect(parseClaimedSlot({ id: 's', dispatch_hops: 7, schedules: SCHEDULE }).dispatchHops).toBe(7);
  });

  it('leaves the hop count out when the row has none, so an attempt starts at zero', () => {
    expect(parseClaimedSlot({ id: 's', schedules: SCHEDULE })).not.toHaveProperty('dispatchHops');
  });
});

describe('parseClaimedSlot', () => {
  it('maps the claim row, its schedule accounts and persona', () => {
    const slot = parseClaimedSlot({
      id: 'slot-1',
      user_id: 'user-1',
      title: 'Porto',
      description: 'copy',
      first_comment: 'hi',
      media_kind: 'upload',
      media_ref: 'up-1',
      media_content_type: 'video/mp4',
      media_claimed_at: '2026-11-27T11:00:00+00:00',
      publish_attempts: 2,
      resumed: true,
      publish_outcomes: [{ provider: 'youtube', accountId: 'yt-1', video: 'v.mp4', status: 'published', attempts: 1 }],
      schedules: SCHEDULE,
    });
    expect(slot).toMatchObject({
      userId: 'user-1',
      firstComment: 'hi',
      mediaKind: 'upload',
      attempts: 2,
    });
    expect(slot.schedule).toMatchObject({
      id: 'sch-1',
      personaId: 'per-1',
      providers: ['youtube', 'threads'],
      pinterestBoardId: 'board',
      personaName: 'Maya',
      aiLabel: true,
    });
    expect(slot.schedule.accountIds.youtube).toEqual(['yt-1']);
    expect(slot.schedule.accountIds.threads).toEqual(['th-1']);
    expect(slot.schedule.accountIds.fanvue).toEqual([]);
    expect(slot.schedule.accountIds.mastodon).toEqual([]);
    expect(slot.outcomes).toHaveLength(1);
  });

  it('reads the Mastodon account ids of the schedule', () => {
    const slot = parseClaimedSlot({
      id: 'slot-1',
      schedules: { ...SCHEDULE, providers: ['mastodon'], mastodon_account_ids: ['mastodon.social:1', ''] },
    });
    expect(slot.schedule.accountIds.mastodon).toEqual(['mastodon.social:1']);
  });

  it('takes the owner from the schedule when the row has none', () => {
    expect(parseClaimedSlot({ id: 's', schedules: SCHEDULE }).userId).toBe('user-1');
  });

  it('tolerates a slot without a schedule or persona and blank optional values', () => {
    const slot = parseClaimedSlot({ id: 's', title: '', schedules: null, publish_outcomes: 'x' });
    expect(slot.userId).toBeNull();
    expect(slot.title).toBeNull();
    expect(slot.attempts).toBe(0);
    expect(slot.resumed).toBe(false);
    expect(slot.outcomes).toEqual([]);
    expect(slot.schedule).toMatchObject({ providers: [], personaId: null, personaName: null, aiLabel: false });
  });

  it('rejects a row without an id', () => {
    expect(() => parseClaimedSlot({})).toThrow('claim_next_publish_slot returned a row without an id');
    expect(() => parseClaimedSlot(null)).toThrow();
  });
});

describe('loadOutcomes', () => {
  it('keeps the persisted shape, defaulting what an older outcome lacks', () => {
    const [outcome] = loadOutcomes([
      { provider: 'youtube', accountId: 'a', video: 'v', status: 'failed', attempts: 2, code: 'x', requiresUser: true, notice: 'n', error: 'e', retryAt: 't', inProgressWaitSeconds: 60, videoUrl: 'u', permalink: 'p', postId: 'i', warnings: ['w', 3] },
      'junk',
    ]);
    expect(outcome).toEqual({
      provider: 'youtube',
      accountId: 'a',
      video: 'v',
      status: 'failed',
      attempts: 2,
      code: 'x',
      requiresUser: true,
      notice: 'n',
      error: 'e',
      retryAt: 't',
      inProgressWaitSeconds: 60,
      videoUrl: 'u',
      permalink: 'p',
      postId: 'i',
      warnings: ['w'],
    });
    expect(loadOutcomes([{}])[0]).toMatchObject({ provider: '', status: '', attempts: null, requiresUser: false });
    expect(loadOutcomes(undefined)).toEqual([]);
  });

  it('preserves a valid RC quota first-failure date and drops an invalid one', () => {
    const [valid] = loadOutcomes([
      { provider: '3speak', accountId: 'a', video: 'v', status: 'retrying', attempts: 0, code: 'rc_quota', requiresUser: false, notice: null, error: null, retryAt: null, rcQuotaFirstFailedAt: '2026-11-27T12:00:00.000Z' },
    ]);
    expect(valid?.rcQuotaFirstFailedAt).toBe('2026-11-27T12:00:00.000Z');
    const [invalid] = loadOutcomes([
      { provider: '3speak', accountId: 'a', video: 'v', status: 'retrying', attempts: 0, code: 'rc_quota', requiresUser: false, notice: null, error: null, retryAt: null, rcQuotaFirstFailedAt: 'not-a-date' },
    ]);
    expect(invalid).not.toHaveProperty('rcQuotaFirstFailedAt');
  });

  it('preserves the detail, idempotency key and Retry-After of an outcome', () => {
    const [outcome] = loadOutcomes([
      {
        provider: 'mastodon',
        accountId: 'mastodon.social:1',
        video: 'clip.mp4',
        status: 'retrying',
        code: 'upload_limit',
        detail: 'HTTP 429 retry later',
        idempotencyKey: 'slot:mastodon:key',
        retryAfterSeconds: 3600,
        retryAt: 'r',
      },
      {
        accountId: 'mastodon.social:2',
        detail: '',
        idempotencyKey: '',
        retryAfterSeconds: -5,
      },
    ]);
    expect(outcome).toMatchObject({
      provider: 'mastodon',
      accountId: 'mastodon.social:1',
      status: 'retrying',
      code: 'upload_limit',
      detail: 'HTTP 429 retry later',
      idempotencyKey: 'slot:mastodon:key',
      retryAfterSeconds: 3600,
      retryAt: 'r',
    });
    expect(loadOutcomes([
      { detail: '', idempotencyKey: '', retryAfterSeconds: -5 },
      { detail: 'x', retryAfterSeconds: Number.NaN },
    ])[0]).not.toHaveProperty('detail');
    expect(loadOutcomes([{ detail: '', idempotencyKey: '', retryAfterSeconds: -5 }])[0]).not.toHaveProperty(
      'retryAfterSeconds',
    );
  });

  it('accepts a zero Retry-After and drops non-string details', () => {
    const [outcome] = loadOutcomes([{ detail: 7, idempotencyKey: 7, retryAfterSeconds: 0 }]);
    expect(outcome).toMatchObject({ retryAfterSeconds: 0 });
    expect(outcome).not.toHaveProperty('detail');
    expect(outcome).not.toHaveProperty('idempotencyKey');
  });

  it('loads a valid retryAfterSeconds and drops invalid values', () => {
    const rows = [90, 200_000, -1, '90', Number.NaN, Number.POSITIVE_INFINITY].map((retryAfterSeconds) => ({
      provider: 'youtube',
      accountId: 'a',
      video: 'v',
      status: 'retrying',
      retryAfterSeconds,
    }));
    const loaded = loadOutcomes(rows);
    expect(loaded[0]?.retryAfterSeconds).toBe(90);
    expect(loaded[1]?.retryAfterSeconds).toBe(25 * 60 * 60);
    for (const item of loaded.slice(2)) expect(item).not.toHaveProperty('retryAfterSeconds');
  });

  it('attemptsOf treats a missing count as zero', () => {
    expect(attemptsOf({ attempts: null })).toBe(0);
    expect(attemptsOf({ attempts: 2.9 })).toBe(2);
  });
});
