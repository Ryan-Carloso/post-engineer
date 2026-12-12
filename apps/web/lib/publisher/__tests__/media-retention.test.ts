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

  it('is null for a slot that cannot be retried', () => {
    expect(slotRetryState('published', [published], future, NOW)).toBeNull();
    expect(slotRetryState('published', [published], past, NOW)).toBeNull();
    expect(slotRetryState('ready', [], future, NOW)).toBeNull();
  });
});
