import { describe, it, expect } from 'vitest';
import { mapSlot, type SlotRow } from '@/lib/schedule-status';

function row(partial: Partial<SlotRow> = {}): SlotRow {
  return {
    id: 'slot-1',
    schedule_id: 's1',
    slot_at: '2030-06-01T10:00:00.000Z',
    status: 'ready',
    title: 'Queued video',
    ...partial,
  };
}

describe('mapSlot', () => {
  it('carries the description and media the status response serves for ready slots', () => {
    const mapped = mapSlot(
      row({
        description: 'Edited outside.',
        media: { kind: 'image', url: 'https://example.com/signed.jpg', contentType: 'image/jpeg' },
      }),
    );

    expect(mapped.description).toBe('Edited outside.');
    expect(mapped.media).toEqual({
      kind: 'image',
      url: 'https://example.com/signed.jpg',
      contentType: 'image/jpeg',
    });
  });

  it('carries the schedule of a calendar post, or that it has none', () => {
    const schedule = { personaId: null, providers: ['youtube'], accountIds: ['ch1'] };
    expect(mapSlot(row({ schedule })).schedule).toEqual(schedule);
    expect(mapSlot(row({ schedule: null })).schedule).toBeNull();
  });

  it('defaults a missing description and media to null', () => {
    const mapped = mapSlot(row());

    expect(mapped.description).toBeNull();
    expect(mapped.media).toBeNull();
  });

  it('narrows malformed media to null instead of passing it through', () => {
    const mapped = mapSlot(row({ media: { kind: 'bogus', url: null, contentType: null } as never }));

    expect(mapped.media).toBeNull();
  });

  it('keeps a non-empty mediaRef and nulls an empty or missing one', () => {
    expect(mapSlot(row({ mediaRef: 'upload-1' })).mediaRef).toBe('upload-1');
    expect(mapSlot(row({ mediaRef: '' })).mediaRef).toBeNull();
    expect(mapSlot(row()).mediaRef).toBeNull();
  });

  it('narrows publish links, keeping the account only when it is a non-empty string', () => {
    const mapped = mapSlot(row({
      publishLinks: [
        { provider: 'youtube', url: 'https://youtube.com/watch?v=1', accountId: 'a' },
        { provider: 'bluesky', url: 'https://bsky.app/profile/x/post/1', accountId: '' },
        { provider: 'telegram', url: 'https://t.me/x/1' },
        { url: 'https://example.com/no-provider' },
        { provider: 'youtube' },
        'not-a-link',
        null,
      ] as never,
    }));

    expect(mapped.publishLinks).toEqual([
      { provider: 'youtube', url: 'https://youtube.com/watch?v=1', accountId: 'a' },
      { provider: 'bluesky', url: 'https://bsky.app/profile/x/post/1' },
      { provider: 'telegram', url: 'https://t.me/x/1' },
    ]);
    expect(mapSlot(row({ publishLinks: 'nope' as never })).publishLinks).toBeUndefined();
    expect(mapSlot(row()).publishLinks).toBeUndefined();
  });

  it('narrows target legs, dropping empty providers and defaulting a missing account to empty', () => {
    const mapped = mapSlot(row({
      targetLegs: [
        { provider: 'youtube', accountId: 'a' },
        { provider: 'instagram' },
        { provider: '', accountId: 'a' },
        { accountId: 'a' },
        42,
        null,
      ] as never,
    }));

    expect(mapped.targetLegs).toEqual([
      { provider: 'youtube', accountId: 'a' },
      { provider: 'instagram', accountId: '' },
    ]);
    expect(mapSlot(row({ targetLegs: 'nope' as never })).targetLegs).toBeUndefined();
    expect(mapSlot(row()).targetLegs).toBeUndefined();
  });
});
