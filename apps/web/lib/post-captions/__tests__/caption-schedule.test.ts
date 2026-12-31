import { describe, expect, it, vi } from 'vitest';
import { YOUTUBE_QUOTA_WINDOW_MS } from '@/lib/youtube-quota-day';
import { CAPTION_PROBE_QUOTA_UNITS, CAPTION_TEXT_MAX_STORAGE_DAYS } from '@/lib/youtube-captions';
import {
  CAPTION_DAILY_BUDGET,
  CAPTION_MAX_ATTEMPTS,
  captionBudgetKey,
  captionTextPurgeAfter,
  nextCaptionAttemptAt,
  takeCaptionBudget,
} from '../caption-schedule';

const NOW = new Date('2026-12-20T10:00:00Z');
const HOUR = 3_600_000;

describe('nextCaptionAttemptAt', () => {
  it('backs retryable outcomes off by doubling from 24 hours', () => {
    expect(nextCaptionAttemptAt('not_ready', 1, NOW)).toEqual(new Date(NOW.getTime() + 24 * HOUR));
    expect(nextCaptionAttemptAt('failed', 2, NOW)).toEqual(new Date(NOW.getTime() + 48 * HOUR));
    expect(nextCaptionAttemptAt('quota_exceeded', 4, NOW)).toEqual(new Date(NOW.getTime() + 192 * HOUR));
  });

  it('stops retrying after the last attempt', () => {
    expect(nextCaptionAttemptAt('not_ready', CAPTION_MAX_ATTEMPTS, NOW)).toBeNull();
  });

  it('never retries a fetched caption or a final failure', () => {
    for (const status of ['ok', 'forbidden', 'scope_missing', 'not_found'] as const) {
      expect(nextCaptionAttemptAt(status, 1, NOW)).toBeNull();
    }
  });

  it('rejects attempts outside the stored range', () => {
    expect(() => nextCaptionAttemptAt('not_ready', 0, NOW)).toThrow('caption attempts must be 1 to 5');
    expect(() => nextCaptionAttemptAt('not_ready', 6, NOW)).toThrow('caption attempts must be 1 to 5');
  });
});

describe('captionTextPurgeAfter', () => {
  it('purges two days before the 30-day limit, so a purge alarm held back a day still lands in time', () => {
    const purge = captionTextPurgeAfter(NOW);
    expect(purge).toEqual(new Date('2027-01-17T10:00:00Z'));
    expect(CAPTION_TEXT_MAX_STORAGE_DAYS * 24 * HOUR - (purge.getTime() - NOW.getTime())).toBe(48 * HOUR);
  });
});

describe('caption budget', () => {
  it('spends at most half the daily YouTube quota on captions', () => {
    expect(CAPTION_DAILY_BUDGET).toBe(20);
    expect(CAPTION_DAILY_BUDGET * CAPTION_PROBE_QUOTA_UNITS).toBeLessThanOrEqual(5_000);
  });

  it('counts per YouTube quota day, which turns at midnight Pacific time', () => {
    expect(captionBudgetKey(new Date('2026-12-21T07:59:59Z'))).toBe('youtube-captions:2026-12-20');
    expect(captionBudgetKey(new Date('2026-12-21T08:00:00Z'))).toBe('youtube-captions:2026-12-21');
    expect(captionBudgetKey(new Date('2026-12-21T00:00:00Z'))).toBe('youtube-captions:2026-12-20');
  });

  it('follows Pacific daylight time in summer', () => {
    expect(captionBudgetKey(new Date('2026-07-01T06:59:59Z'))).toBe('youtube-captions:2026-06-30');
    expect(captionBudgetKey(new Date('2026-07-01T07:00:00Z'))).toBe('youtube-captions:2026-07-01');
  });

  it('allows a probe while the day count is within the budget', async () => {
    const counter = vi.fn(async () => ({ count: CAPTION_DAILY_BUDGET }));
    await expect(takeCaptionBudget(counter, NOW)).resolves.toBe(true);
    expect(counter).toHaveBeenCalledWith('youtube-captions:2026-12-20', YOUTUBE_QUOTA_WINDOW_MS);
  });

  it('refuses once the day budget is spent', async () => {
    await expect(takeCaptionBudget(async () => ({ count: CAPTION_DAILY_BUDGET + 1 }), NOW)).resolves.toBe(false);
  });
});
