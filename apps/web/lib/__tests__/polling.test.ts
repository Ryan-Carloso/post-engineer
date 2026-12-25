import { describe, expect, it } from 'vitest';
import {
  ACTIVE_POLL_INTERVAL_MS,
  DUE_SOON_WINDOW_MS,
  MAX_TIMER_DELAY_MS,
  MEDIA_URL_REFRESH_INTERVAL_MS,
  PARKED_RETRY_POLL_INTERVAL_MS,
  PUBLISHING_POLL_INTERVAL_MS,
  postDetailPollInterval,
  scheduleRangePollInterval,
  scheduleStatusPollInterval,
} from '../polling';
import { slotRetryState } from '../publisher/media-retention';

const NOW = Date.parse('2030-06-01T12:00:00.000Z');
const iso = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString();
const statusWith = (slots: { status: string; slotAt: string }[]): number | false =>
  scheduleStatusPollInterval({ upcoming: slots }, NOW);

describe('scheduleStatusPollInterval and scheduleRangePollInterval', () => {
  it('stops polling when no slot is publishing or waiting to become ready', () => {
    expect(statusWith([])).toBe(false);
    expect(statusWith([{ status: 'awaiting_approval', slotAt: iso(0) }])).toBe(false);
    expect(statusWith([{ status: 'published', slotAt: iso(-60_000) }])).toBe(false);
    expect(statusWith([{ status: 'failed', slotAt: iso(-60_000) }])).toBe(false);
    expect(statusWith([{ status: 'ready', slotAt: 'not-a-date' }])).toBe(false);
    expect(scheduleStatusPollInterval(undefined, NOW)).toBe(false);
    expect(scheduleRangePollInterval(undefined, NOW)).toBe(false);
  });

  it('polls actively while a slot is publishing or a ready slot is due soon or overdue', () => {
    expect(statusWith([{ status: 'publishing', slotAt: iso(3_600_000) }])).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(statusWith([{ status: 'ready', slotAt: iso(DUE_SOON_WINDOW_MS) }])).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(statusWith([{ status: 'ready', slotAt: iso(DUE_SOON_WINDOW_MS + 1) }])).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(statusWith([{ status: 'ready', slotAt: iso(-1) }])).toBe(ACTIVE_POLL_INTERVAL_MS);
  });

  it('schedules one wake-up at the due-soon boundary instead of polling while far away', () => {
    expect(statusWith([{ status: 'ready', slotAt: iso(6 * 60_000) }])).toBe(60_000);
    expect(statusWith([{ status: 'ready', slotAt: iso(60 * 60_000) }])).toBe(55 * 60_000);
    expect(statusWith([{ status: 'ready', slotAt: iso(30 * 24 * 60 * 60_000) }])).toBe(MAX_TIMER_DELAY_MS);
    const earlier = statusWith([
      { status: 'ready', slotAt: iso(60 * 60_000) },
      { status: 'ready', slotAt: iso(20 * 60_000) },
    ]);
    expect(earlier).toBe(15 * 60_000);
  });

  it('reads upcoming slots and range slots respectively', () => {
    const active = [{ status: 'publishing', slotAt: iso(0) }];
    expect(scheduleStatusPollInterval({ upcoming: active }, NOW)).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(scheduleStatusPollInterval({ upcoming: [], hasPublishing: true }, NOW)).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(scheduleRangePollInterval({ slots: active }, NOW)).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(scheduleRangePollInterval({ slots: [] }, NOW)).toBe(false);
  });

  it('refreshes before signed media URLs expire in lists', () => {
    const withMedia = { status: 'ready', slotAt: iso(6 * 60 * 60_000), media: { url: 'https://signed.test/pic.jpg' } };
    expect(statusWith([withMedia])).toBe(MEDIA_URL_REFRESH_INTERVAL_MS);
    expect(scheduleRangePollInterval({ slots: [withMedia] }, NOW)).toBe(MEDIA_URL_REFRESH_INTERVAL_MS);
    expect(scheduleStatusPollInterval({
      upcoming: [],
      recent: [{ status: 'published', slotAt: iso(-60_000), media: { url: 'https://signed.test/thumb.jpg' } }],
    }, NOW)).toBe(false);
  });
});

describe('postDetailPollInterval', () => {
  it('polls only while publishing or near due time, with one bounded wake-up when far away', () => {
    expect(postDetailPollInterval({ slot: { status: 'publishing', slotAt: iso(0) } }, NOW)).toBe(PUBLISHING_POLL_INTERVAL_MS);
    expect(postDetailPollInterval({ slot: { status: 'ready', slotAt: iso(DUE_SOON_WINDOW_MS) } }, NOW)).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(postDetailPollInterval({ slot: { status: 'ready', slotAt: iso(DUE_SOON_WINDOW_MS + 1) } }, NOW)).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(postDetailPollInterval({ slot: { status: 'ready', slotAt: iso(6 * 60_000) } }, NOW)).toBe(60_000);
    expect(postDetailPollInterval({ slot: { status: 'ready', slotAt: iso(60 * 60_000) } }, NOW)).toBe(55 * 60_000);
    expect(postDetailPollInterval({ slot: { status: 'ready', slotAt: iso(30 * 24 * 60 * 60_000) } }, NOW)).toBe(MAX_TIMER_DELAY_MS);
    expect(postDetailPollInterval({ slot: { status: 'published', slotAt: iso(-60_000) } }, NOW)).toBe(false);
    expect(postDetailPollInterval({ slot: { status: 'awaiting_approval', slotAt: iso(0) } }, NOW)).toBe(false);
    expect(postDetailPollInterval({ slot: { status: 'ready', slotAt: 'not-a-date' } }, NOW)).toBe(false);
    expect(postDetailPollInterval(null, NOW)).toBe(false);
    expect(postDetailPollInterval(undefined, NOW)).toBe(false);
  });

  it('refreshes before signed media URLs expire', () => {
    expect(postDetailPollInterval({
      slot: { status: 'published', customThumbnailUrl: 'https://signed.test/thumb.jpg' },
    }, NOW)).toBe(MEDIA_URL_REFRESH_INTERVAL_MS);
    expect(postDetailPollInterval({
      slot: { status: 'failed', media: { url: 'https://signed.test/video.mp4' } },
    }, NOW)).toBe(MEDIA_URL_REFRESH_INTERVAL_MS);
    expect(postDetailPollInterval({
      slot: { status: 'ready', slotAt: iso(6 * 60 * 60_000), media: { url: 'https://signed.test/video.mp4' } },
    }, NOW)).toBe(MEDIA_URL_REFRESH_INTERVAL_MS);
    expect(postDetailPollInterval({
      slot: { status: 'ready', slotAt: iso(DUE_SOON_WINDOW_MS), media: { url: 'https://signed.test/video.mp4' } },
    }, NOW)).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(postDetailPollInterval({
      slot: { status: 'publishing', media: { url: 'https://signed.test/video.mp4' } },
    }, NOW)).toBe(PUBLISHING_POLL_INTERVAL_MS);
    expect(postDetailPollInterval({
      slot: { status: 'published', customThumbnailUrl: null, media: { url: null } },
    }, NOW)).toBe(false);
  });

  it.each(['available', 'media_expired'] as const)('slows to 5 minutes while parked for a far retry (%s)', (retry) => {
    expect(PARKED_RETRY_POLL_INTERVAL_MS).toBe(5 * 60_000);
    expect(postDetailPollInterval({ slot: { status: 'publishing', retry } }, NOW)).toBe(PARKED_RETRY_POLL_INTERVAL_MS);
    expect(postDetailPollInterval({
      slot: { status: 'publishing', retry, media: { url: 'https://signed.test/video.mp4' } },
    }, NOW)).toBe(PARKED_RETRY_POLL_INTERVAL_MS);
  });

  it.each([null, undefined])('keeps 15 seconds while publishing with retry %s', (retry) => {
    expect(postDetailPollInterval({ slot: { status: 'publishing', retry } }, NOW)).toBe(PUBLISHING_POLL_INTERVAL_MS);
  });

  it('keeps 15 seconds while one account is parked and another is still uploading', () => {
    const retryAt = iso(6 * 60 * 60_000);
    const parked = { status: 'retrying', code: 'upload_limit', retryAt };
    const intervalFor = (outcomes: unknown[]): number | false => postDetailPollInterval({
      slot: { status: 'publishing', retry: slotRetryState('publishing', outcomes, iso(24 * 60 * 60_000), new Date(NOW), retryAt) },
    }, NOW);
    expect(intervalFor([parked, { status: 'published' }])).toBe(PARKED_RETRY_POLL_INTERVAL_MS);
    expect(intervalFor([parked, { status: 'retrying', code: 'transient', retryAt: null }])).toBe(PUBLISHING_POLL_INTERVAL_MS);
  });

  it('leaves a parked slot to the schedule list interval', () => {
    const parked = { status: 'publishing', slotAt: iso(0), retry: 'available' as const };
    expect(scheduleStatusPollInterval({ upcoming: [parked] }, NOW)).toBe(ACTIVE_POLL_INTERVAL_MS);
  });
});
