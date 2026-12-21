import { describe, expect, it } from 'vitest';
import { presentSlotDetail } from '../slot-detail-present.js';

describe('presentSlotDetail', () => {
  it('presents an expired slot as its own status', () => {
    const detail = {
      success: true as const,
      slot: {
        id: 'slot-1',
        scheduleId: 'sched-1',
        slotAt: '2026-11-01T10:00:00.000Z',
        status: 'expired',
        title: 'Post',
        error: null,
        publishedAt: null,
        publishLinks: [],
        userNotices: [],
        providerFailures: [],
        postUrl: null,
      },
      schedule: {
        id: 'sched-1',
        personaId: null,
        providers: [],
        youtubeAccountIds: [],
        instagramAccountIds: [],
        linkedinAccountIds: [],
        blueskyAccountIds: [],
        threadsAccountIds: [],
        facebookAccountIds: [],
        pinterestAccountIds: [],
        pinterestBoardId: null,
        threespeakAccountIds: [],
        rumbleAccountIds: [],
        fanvueAccountIds: [],
        telegramAccountIds: [],
        tumblrAccountIds: [], ghostAccountIds: [],
        wordpressAccountIds: [], bloggerAccountIds: [],
        mastodonAccountIds: [], hashnodeAccountIds: [],
        timezone: 'UTC',
        publishMode: 'scheduled' as const,
      },
      persona: null,
    };
    const presented = presentSlotDetail(detail as never);
    expect(presented.post.status).toBe('expired');
    expect(presented.post.publishedAt).toBeNull();
  });
});

describe('presentSlotDetail retry warning', () => {
  it('carries nextRetryAt and retryNotice to the agent', () => {
    const detail = {
      success: true as const,
      slot: {
        id: 'slot-2',
        scheduleId: 'sched-1',
        slotAt: '2026-12-20T21:31:47.000Z',
        status: 'publishing',
        title: 'Post',
        error: null,
        publishedAt: null,
        publishLinks: [],
        userNotices: [],
        providerFailures: [],
        postUrl: null,
        nextRetryAt: '2026-12-21T21:32:30.000Z',
        retryNotice: 'Automatic retry is scheduled for 2026-12-21T21:32:30.000Z, about 24 hours from now.',
      },
      schedule: {
        id: 'sched-1',
        personaId: null,
        providers: [],
        youtubeAccountIds: [],
        instagramAccountIds: [],
        linkedinAccountIds: [],
        blueskyAccountIds: [],
        threadsAccountIds: [],
        facebookAccountIds: [],
        pinterestAccountIds: [],
        pinterestBoardId: null,
        threespeakAccountIds: [],
        rumbleAccountIds: [],
        fanvueAccountIds: [],
        telegramAccountIds: [],
        tumblrAccountIds: [], ghostAccountIds: [],
        wordpressAccountIds: [], bloggerAccountIds: [],
        mastodonAccountIds: [], hashnodeAccountIds: [],
        timezone: 'UTC',
        publishMode: 'asap' as const,
      },
      persona: null,
    };
    const presented = presentSlotDetail(detail as never);
    expect(presented.post.nextRetryAt).toBe('2026-12-21T21:32:30.000Z');
    expect(presented.post.retryNotice).toContain('24 hours');
  });
});
