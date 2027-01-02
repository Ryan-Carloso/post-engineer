import { describe, expect, it } from 'vitest';
import { allAccountsPublished, slotRetryState } from '@/lib/publisher/media-retention';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const published = { status: 'published' };
const failed = { status: 'failed' };

describe('allAccountsPublished', () => {
  it('is true only when every outcome published', () => {
    expect(allAccountsPublished([published, published])).toBe(true);
    expect(allAccountsPublished([published, failed])).toBe(false);
    expect(allAccountsPublished([{ status: 'retrying' }])).toBe(false);
  });

  it('is false for no outcomes or a non-array, so media is never released by default', () => {
    expect(allAccountsPublished([])).toBe(false);
    expect(allAccountsPublished(null)).toBe(false);
    expect(allAccountsPublished('published')).toBe(false);
  });
});

describe('which slots can be retried', () => {
  const future = new Date(NOW.getTime() + 60_000).toISOString();

  it('does not retry a fully published slot or a live one', () => {
    expect(slotRetryState('published', [published], future, NOW)).toBeNull();
    expect(slotRetryState('ready', [failed], future, NOW)).toBeNull();
    expect(slotRetryState('publishing', [failed], future, NOW)).toBeNull();
  });
});

describe('slotRetryState', () => {
  const future = new Date(NOW.getTime() + 60_000).toISOString();
  const past = new Date(NOW.getTime() - 60_000).toISOString();

  it('is available while the media is kept', () => {
    expect(slotRetryState('failed', [], future, NOW)).toBe('available');
    expect(slotRetryState('published', [published, failed], future, NOW)).toBe('available');
  });

  it('is media_expired once the window closed, or when no media was kept', () => {
    expect(slotRetryState('failed', [], past, NOW)).toBe('media_expired');
    expect(slotRetryState('failed', [], NOW.toISOString(), NOW)).toBe('media_expired');
    expect(slotRetryState('failed', [], null, NOW)).toBe('media_expired');
    expect(slotRetryState('failed', [], 'not a date', NOW)).toBe('media_expired');
  });

  it('is media_expired when the referenced upload row is missing, even inside the window', () => {
    expect(slotRetryState('failed', [], future, NOW, null, true)).toBe('media_expired');
    expect(slotRetryState('published', [published, failed], future, NOW, null, true)).toBe('media_expired');
    expect(slotRetryState('ready', [], future, NOW, null, true)).toBeNull();
  });

  it('is null for a slot that cannot be retried', () => {
    expect(slotRetryState('published', [published], future, NOW)).toBeNull();
    expect(slotRetryState('published', [published], past, NOW)).toBeNull();
    expect(slotRetryState('ready', [], future, NOW)).toBeNull();
  });
});

describe('parked far-retry slots can be retried now', () => {
  const mediaFuture = new Date(NOW.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const dayRetryAt = new Date(NOW.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const limitRetryAt = new Date(NOW.getTime() + 6 * 60 * 60 * 1000).toISOString();
  const leaseUntil = new Date(NOW.getTime() + 10 * 60 * 1000).toISOString();

  it('offers retry now on a day-retry parked slot', () => {
    const outcomes = [{ status: 'retrying', code: 'transient', dayRetryUsed: true, retryAt: dayRetryAt }];
    expect(slotRetryState('publishing', outcomes, mediaFuture, NOW, dayRetryAt)).toBe('available');
  });

  it('offers retry now on an upload-limit parked slot', () => {
    const outcomes = [{ status: 'retrying', code: 'upload_limit', retryAt: limitRetryAt }];
    expect(slotRetryState('publishing', outcomes, mediaFuture, NOW, limitRetryAt)).toBe('available');
  });

  it('never offers retry while an attempt is in flight under its lease', () => {
    const outcomes = [{ status: 'retrying', code: 'transient', retryAt: leaseUntil }];
    expect(slotRetryState('publishing', outcomes, mediaFuture, NOW, leaseUntil)).toBeNull();
  });

  it('never offers retry when a retrying outcome is already due', () => {
    const due = new Date(NOW.getTime() - 60_000).toISOString();
    const outcomes = [{ status: 'retrying', code: 'upload_limit', retryAt: due }];
    expect(slotRetryState('publishing', outcomes, mediaFuture, NOW, dayRetryAt)).toBeNull();
  });
});
