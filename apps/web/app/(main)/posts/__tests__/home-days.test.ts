import { describe, expect, it } from 'vitest';
import type { ScheduledSlot } from '@/lib/api';
import { attentionSlots, homeRange, needsAttention, ownerSlot } from '../home-days';

const NOW = new Date(2030, 5, 15, 12, 0);

function at(dayOffset: number, hour = 9): string {
  return new Date(2030, 5, 15 + dayOffset, hour).toISOString();
}

function slot(id: string, overrides: Partial<ScheduledSlot> = {}): ScheduledSlot {
  return { id, scheduleId: 's1', slotAt: at(1), status: 'ready', title: id, ...overrides };
}

const ids = (slots: readonly ScheduledSlot[]): string[] => slots.map((item) => item.id);

describe('homeRange', () => {
  it('covers two weeks back and a month ahead, keyed by day', () => {
    const range = homeRange(NOW);
    expect(range).toEqual({
      key: 'home-2030-06-15',
      from: new Date(2030, 5, 1).toISOString(),
      to: new Date(2030, 6, 16).toISOString(),
    });
    expect(homeRange(new Date(2030, 5, 15, 23)).key).toBe(range.key);
  });
});

describe('attentionSlots', () => {
  it('lists the failures of the last week, newest first, and leaves older ones out', () => {
    const slots = [
      slot('old', { status: 'failed', slotAt: at(-10) }),
      slot('older', { status: 'failed', slotAt: at(-3) }),
      slot('newer', { status: 'expired', slotAt: at(-1) }),
      slot('fine'),
    ];
    expect(ids(attentionSlots(slots, NOW))).toEqual(['newer', 'older']);
  });
});

describe('needsAttention', () => {
  it('flags a post still publishing when a network reports a failure', () => {
    expect(needsAttention(slot('limit', {
      status: 'publishing',
      providerFailures: [{ provider: 'youtube', accountId: 'a', code: 'upload_limit', status: 'retrying', requiresUser: false, notice: '' }],
    }))).toBe(true);
    expect(needsAttention(slot('moving', { status: 'publishing' }))).toBe(false);
  });
});

const ytFailure = {
  provider: 'youtube', accountId: 'a', code: 'upload_limit', status: 'failed' as const, requiresUser: true, notice: '',
};

function failedTwin(overrides: Partial<ScheduledSlot> = {}): ScheduledSlot {
  return slot('failed-twin', {
    status: 'failed',
    title: 'Same video',
    mediaRef: 'upload-1',
    slotAt: at(-1),
    providerFailures: [ytFailure],
    ...overrides,
  });
}

describe('attentionSlots covered legs', () => {
  it('hides a failed leg a twin already published for the same provider and account', () => {
    const twin = slot('twin', {
      status: 'published',
      title: 'Same video',
      mediaRef: 'upload-1',
      publishLinks: [{ provider: 'youtube', accountId: 'a', url: 'https://youtube.com/watch?v=1' }],
    });
    expect(ids(attentionSlots([failedTwin(), twin], NOW))).toEqual([]);
  });

  it('hides a failed leg a clean ready twin is scheduled to publish', () => {
    const twin = slot('twin', {
      status: 'ready',
      title: 'Same video',
      mediaRef: 'upload-1',
      targetLegs: [{ provider: 'youtube', accountId: 'a' }],
    });
    expect(ids(attentionSlots([failedTwin(), twin], NOW))).toEqual([]);
  });

  it('hides a failed leg a clean publishing twin is working on', () => {
    const twin = slot('twin', {
      status: 'publishing',
      title: 'Same video',
      mediaRef: 'upload-1',
      targetLegs: [{ provider: 'youtube', accountId: 'a' }],
    });
    expect(ids(attentionSlots([failedTwin(), twin], NOW))).toEqual([]);
  });

  it('keeps a failure whose twin only covers a different provider', () => {
    const twin = slot('twin', {
      status: 'published',
      title: 'Same video',
      mediaRef: 'upload-1',
      publishLinks: [{ provider: 'bluesky', accountId: 'a', url: 'https://bsky.app/profile/x/post/1' }],
      targetLegs: [{ provider: 'bluesky', accountId: 'a' }],
    });
    expect(ids(attentionSlots([failedTwin(), twin], NOW))).toEqual(['failed-twin']);
  });

  it('keeps a failure whose twin covers the same provider on a different account', () => {
    const twin = slot('twin', {
      status: 'published',
      title: 'Same video',
      mediaRef: 'upload-1',
      publishLinks: [{ provider: 'youtube', accountId: 'other', url: 'https://youtube.com/watch?v=2' }],
    });
    expect(ids(attentionSlots([failedTwin(), twin], NOW))).toEqual(['failed-twin']);
  });

  it('keeps a failure when the twin failed the same leg too', () => {
    const twin = slot('twin', {
      status: 'failed',
      title: 'Same video',
      mediaRef: 'upload-1',
      targetLegs: [{ provider: 'youtube', accountId: 'a' }],
      providerFailures: [ytFailure],
    });
    expect(ids(attentionSlots([failedTwin(), twin], NOW))).toContain('failed-twin');
  });

  it('keeps a failure when the twin is a different post with the same title', () => {
    const twin = slot('twin', {
      status: 'published',
      title: 'Same video',
      mediaRef: 'upload-2',
      publishLinks: [{ provider: 'youtube', accountId: 'a', url: 'https://youtube.com/watch?v=1' }],
    });
    expect(ids(attentionSlots([failedTwin(), twin], NOW))).toEqual(['failed-twin']);
  });

  it('keeps a fully failed slot with no twin at all', () => {
    expect(ids(attentionSlots([failedTwin()], NOW))).toEqual(['failed-twin']);
  });

  it('does not cover a text-only slot from schedule and title alone', () => {
    const textFailed = slot('text-failed', {
      status: 'failed',
      title: 'Same announcement',
      slotAt: at(-1),
      providerFailures: [ytFailure],
    });
    const textTwin = slot('text-twin', {
      status: 'ready',
      title: 'Same announcement',
      targetLegs: [{ provider: 'youtube', accountId: 'a' }],
    });
    expect(ids(attentionSlots([textFailed, textTwin], NOW))).toEqual(['text-failed']);
  });

  it('keeps the slot but drops only the covered leg when another leg still fails', () => {
    const igFailure = {
      provider: 'instagram', accountId: 'ig1', code: 'retries_exhausted', status: 'failed' as const, requiresUser: true, notice: '',
    };
    const failed = failedTwin({ providerFailures: [ytFailure, igFailure] });
    const twin = slot('twin', {
      status: 'published',
      title: 'Same video',
      mediaRef: 'upload-1',
      publishLinks: [{ provider: 'youtube', accountId: 'a', url: 'https://youtube.com/watch?v=1' }],
    });
    const result = attentionSlots([failed, twin], NOW);
    expect(ids(result)).toEqual(['failed-twin']);
    expect(result[0]?.providerFailures).toEqual([igFailure]);
  });
});

describe('attentionSlots dismissals', () => {
  const dismissal = { slotId: 'failed-twin', provider: 'youtube', accountId: 'a', code: 'upload_limit' };

  it('hides a dismissed leg and drops the banner count', () => {
    expect(ids(attentionSlots([failedTwin()], NOW, [dismissal]))).toEqual([]);
  });

  it('does not hide a leg dismissed for another user slot', () => {
    expect(ids(attentionSlots([failedTwin()], NOW, [{ ...dismissal, slotId: 'someone-else' }]))).toEqual(['failed-twin']);
  });

  it('shows the slot again when a new failure code appears on the same leg', () => {
    const failed = failedTwin({
      providerFailures: [{ ...ytFailure, code: 'retries_exhausted' }],
    });
    expect(ids(attentionSlots([failed], NOW, [dismissal]))).toEqual(['failed-twin']);
  });

  it('hides an unexplained failed slot only with the slot-level dismissal', () => {
    const bare = slot('bare', { status: 'failed', slotAt: at(-1) });
    expect(ids(attentionSlots([bare], NOW, []))).toEqual(['bare']);
    expect(ids(attentionSlots([bare], NOW, [{ slotId: 'bare', provider: 'slot', accountId: '', code: 'slot_failed' }]))).toEqual([]);
    expect(ids(attentionSlots([bare], NOW, [dismissal]))).toEqual(['bare']);
  });
});

describe('attentionSlots coverage edges', () => {
  it('matches titles after trimming, but never matches an empty or missing title', () => {
    const paddedTwin = slot('twin', {
      status: 'published',
      title: '  Same video  ',
      mediaRef: 'upload-1',
      publishLinks: [{ provider: 'youtube', accountId: 'a', url: 'https://youtube.com/watch?v=1' }],
    });
    expect(ids(attentionSlots([failedTwin(), paddedTwin], NOW))).toEqual([]);

    const untitled = failedTwin({ title: null });
    const untitledTwin = slot('twin', {
      status: 'published',
      title: null,
      mediaRef: 'upload-1',
      publishLinks: [{ provider: 'youtube', accountId: 'a', url: 'https://youtube.com/watch?v=1' }],
    });
    expect(ids(attentionSlots([untitled, untitledTwin], NOW))).toEqual(['failed-twin']);

    const renamedTwin = slot('twin', {
      status: 'published',
      title: 'Another video',
      mediaRef: 'upload-1',
      publishLinks: [{ provider: 'youtube', accountId: 'a', url: 'https://youtube.com/watch?v=1' }],
    });
    expect(ids(attentionSlots([failedTwin(), renamedTwin], NOW))).toEqual(['failed-twin']);
  });

  it('does not cover when only one side carries the media ref', () => {
    const reflessTwin = slot('twin', {
      status: 'published',
      title: 'Same video',
      publishLinks: [{ provider: 'youtube', accountId: 'a', url: 'https://youtube.com/watch?v=1' }],
    });
    expect(ids(attentionSlots([failedTwin(), reflessTwin], NOW))).toEqual(['failed-twin']);

    const reflessFailed = failedTwin({ mediaRef: null });
    const twin = slot('twin', {
      status: 'published',
      title: 'Same video',
      mediaRef: 'upload-1',
      publishLinks: [{ provider: 'youtube', accountId: 'a', url: 'https://youtube.com/watch?v=1' }],
    });
    expect(ids(attentionSlots([reflessFailed, twin], NOW))).toEqual(['failed-twin']);
  });

  it('treats a publish link without an account as covering every account of that provider', () => {
    const twin = slot('twin', {
      status: 'published',
      title: 'Same video',
      mediaRef: 'upload-1',
      publishLinks: [{ provider: 'youtube', url: 'https://youtube.com/watch?v=1' }],
    });
    expect(ids(attentionSlots([failedTwin(), twin], NOW))).toEqual([]);
  });

  it('does not cover from a twin whose own status cannot carry the post anymore', () => {
    const twin = slot('twin', {
      status: 'expired',
      slotAt: at(-10),
      title: 'Same video',
      mediaRef: 'upload-1',
      targetLegs: [{ provider: 'youtube', accountId: 'a' }],
    });
    expect(ids(attentionSlots([failedTwin(), twin], NOW))).toEqual(['failed-twin']);
  });

  it('does not cover when the twin carries the same leg as a user notice', () => {
    const notice = { provider: 'youtube', accountId: 'a', code: 'token_expired' as const, requiresUser: true as const, notice: '' };
    const twin = slot('twin', {
      status: 'ready',
      slotAt: at(-10),
      title: 'Same video',
      mediaRef: 'upload-1',
      targetLegs: [{ provider: 'youtube', accountId: 'a' }],
      userNotices: [notice],
    });
    expect(ids(attentionSlots([failedTwin(), twin], NOW))).toEqual(['failed-twin']);
  });

  it('covers when the twin notice is for another account of the same provider', () => {
    const notice = { provider: 'youtube', accountId: 'other', code: 'token_expired' as const, requiresUser: true as const, notice: '' };
    const twin = slot('twin', {
      status: 'ready',
      slotAt: at(-10),
      title: 'Same video',
      mediaRef: 'upload-1',
      targetLegs: [{ provider: 'youtube', accountId: 'a' }],
      userNotices: [notice],
    });
    expect(ids(attentionSlots([failedTwin(), twin], NOW))).toEqual([]);
  });

  it('keeps a leg that only ever arrived as a user notice', () => {
    const noticeOnly = slot('notice-only', {
      status: 'failed',
      slotAt: at(-1),
      userNotices: [{ provider: 'youtube', accountId: 'a', code: 'token_expired', requiresUser: true, notice: '' }],
    });
    expect(needsAttention(noticeOnly)).toBe(true);
    expect(ids(attentionSlots([noticeOnly], NOW, [{ slotId: 'notice-only', provider: 'youtube', accountId: 'a', code: 'token_expired' }]))).toEqual([]);
  });

  it('still counts a leg reported as both a failure and a notice', () => {
    const failure = { ...ytFailure, code: 'retries_exhausted' as const };
    const notice = { provider: 'youtube', accountId: 'a', code: 'retries_exhausted' as const, requiresUser: true as const, notice: '' };
    const both = failedTwin({ providerFailures: [failure], userNotices: [notice] });
    expect(needsAttention(both)).toBe(true);
    expect(ids(attentionSlots([both], NOW, [{ slotId: 'failed-twin', provider: 'youtube', accountId: 'a', code: 'retries_exhausted' }]))).toEqual([]);
  });

  it('drops only the covered notice and keeps the open one on the slot', () => {
    const igNotice = { provider: 'instagram', accountId: 'ig1', code: 'token_expired' as const, requiresUser: true as const, notice: '' };
    const failed = failedTwin({ userNotices: [igNotice] });
    const twin = slot('twin', {
      status: 'published',
      title: 'Same video',
      mediaRef: 'upload-1',
      publishLinks: [{ provider: 'youtube', accountId: 'a', url: 'https://youtube.com/watch?v=1' }],
    });
    const result = attentionSlots([failed, twin], NOW);
    expect(ids(result)).toEqual(['failed-twin']);
    expect(result[0]?.userNotices).toEqual([igNotice]);
    expect(result[0]?.providerFailures).toEqual([]);
  });

  it('includes a failure exactly at the seven-day boundary and excludes one just before it', () => {
    const boundary = slot('boundary', { status: 'failed', slotAt: new Date(2030, 5, 8).toISOString() });
    const before = slot('before', { status: 'failed', slotAt: new Date(2030, 5, 7, 23, 59).toISOString() });
    expect(ids(attentionSlots([boundary, before], NOW))).toEqual(['boundary']);
  });
});

describe('attentionSlots mutes', () => {
  const rcFailure = { provider: '3speak', accountId: 'hive-1', code: 'rc_quota', status: 'retrying' as const, requiresUser: false, notice: '' };
  const rcMute = { provider: '3speak', accountId: 'hive-1', code: 'rc_quota' as const };
  const waiting = (id: string, overrides: Partial<ScheduledSlot> = {}) =>
    slot(id, { status: 'publishing', slotAt: at(-1), providerFailures: [rcFailure], ...overrides });

  it('hides the muted cause on every post of that account', () => {
    expect(ids(attentionSlots([waiting('a'), waiting('b')], NOW))).toHaveLength(2);
    expect(attentionSlots([waiting('a'), waiting('b')], NOW, [], [rcMute])).toEqual([]);
  });

  it('keeps the same cause on another account', () => {
    const other = waiting('other', { providerFailures: [{ ...rcFailure, accountId: 'hive-2' }] });
    expect(ids(attentionSlots([other], NOW, [], [rcMute]))).toEqual(['other']);
  });

  it('keeps a different failure of the muted account and drops only the muted leg', () => {
    const tokenFailure = { ...rcFailure, code: 'token_expired', status: 'failed' as const, requiresUser: true };
    const [shown] = attentionSlots([waiting('a', { providerFailures: [rcFailure, tokenFailure] })], NOW, [], [rcMute]);
    expect(shown?.providerFailures).toEqual([tokenFailure]);
  });

  it('stays muted when the post fails for good on that cause', () => {
    const final = slot('final', {
      status: 'failed',
      slotAt: at(-1),
      providerFailures: [ytFailure],
      userNotices: [{ provider: 'youtube', accountId: 'a', code: 'upload_limit' as never, requiresUser: true, notice: '' }],
    });
    expect(attentionSlots([final], NOW, [], [{ provider: 'youtube', accountId: 'a', code: 'upload_limit' }])).toEqual([]);
  });
});

describe('ownerSlot', () => {
  const retrying = { provider: '3speak', accountId: 'hive-1', code: 'rc_quota', status: 'retrying' as const, requiresUser: false, notice: '' };
  const mute = { provider: 'youtube', accountId: 'a', code: 'upload_limit' as const };

  it('leaves out a post whose only failures retry on their own', () => {
    expect(ownerSlot(slot('a', { status: 'publishing', providerFailures: [retrying] }))).toBeNull();
  });

  it('leaves out a post that failed for good on a muted cause', () => {
    const failed = slot('a', { status: 'failed', providerFailures: [ytFailure] });
    expect(ownerSlot(failed)).not.toBeNull();
    expect(ownerSlot(failed, [mute])).toBeNull();
  });

  it('keeps only the failure that needs the owner', () => {
    expect(ownerSlot(slot('a', { status: 'publishing', providerFailures: [retrying, ytFailure] }))?.providerFailures).toEqual([ytFailure]);
  });

  it('keeps a failed post without a reason and leaves out a healthy one', () => {
    expect(ownerSlot(slot('a', { status: 'failed' }))).not.toBeNull();
    expect(ownerSlot(slot('a', { status: 'published' }))).toBeNull();
  });
});
