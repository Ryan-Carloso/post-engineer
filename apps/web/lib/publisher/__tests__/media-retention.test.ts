import { describe, expect, it, vi } from 'vitest';
import { FAILED_MEDIA_RETENTION_DAYS, allAccountsPublished, retainSlotMedia, slotRetryState } from '@/lib/publisher/media-retention';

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

  it('retries a failed slot and a published slot with a failed account', () => {
    expect(slotRetryState('failed', [], future, NOW)).toBe('available');
    expect(slotRetryState('published', [published, failed], future, NOW)).toBe('available');
  });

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

describe('FAILED_MEDIA_RETENTION_DAYS', () => {
  it('keeps the media for 7 days', () => {
    expect(FAILED_MEDIA_RETENTION_DAYS).toBe(7);
  });
});

describe('retainSlotMedia', () => {
  it('calls retain_slot_media with the slot and the 7-day expiry', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    await retainSlotMedia({ rpc } as never, 'slot-1', NOW);
    expect(rpc).toHaveBeenCalledWith('retain_slot_media', { p_slot_id: 'slot-1', p_expires_at: '2026-12-07T12:00:00.000Z' });
  });

  it('throws on a database error instead of swallowing it', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'permission denied' } }));
    await expect(retainSlotMedia({ rpc } as never, 'slot-1', NOW)).rejects.toThrow('retain_slot_media failed: permission denied');
  });
});
