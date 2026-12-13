import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { LIVE_UPLOAD_SLOT_STATUSES, listLiveUploadIds } from '../scheduled-upload-slots';

type QueryResult = { data: unknown; error: { message: string } | null };

function fakeClient(media: QueryResult, thumbnail: QueryResult = { data: [], error: null }) {
  const inStatus = vi.fn(async () => media);
  const inRef = vi.fn(() => ({ in: inStatus }));
  const eq = vi.fn(() => ({ in: inRef }));
  const thumbnailInStatus = vi.fn(async () => thumbnail);
  const thumbnailInRef = vi.fn(() => ({ in: thumbnailInStatus }));
  const select = vi.fn((columns: string) => (columns.startsWith('thumbnail_upload_id') ? { in: thumbnailInRef } : { eq }));
  const from = vi.fn(() => ({ select }));
  const client = { from } as unknown as SupabaseClient;
  return { client, from, select, eq, inRef, inStatus, thumbnailInRef, thumbnailInStatus };
}

describe('listLiveUploadIds', () => {
  it('answers the uploads a post that has not finished yet still needs', async () => {
    const fake = fakeClient({
      data: [
        { media_ref: 'u1' },
        { media_ref: 'u1' },
        { media_ref: 'u2' },
        { media_ref: null },
      ],
      error: null,
    });

    const live = await listLiveUploadIds(fake.client, ['u1', 'u2', 'u3']);

    expect(fake.from).toHaveBeenCalledWith('scheduled_posts');
    expect(fake.eq).toHaveBeenCalledWith('media_kind', 'upload');
    expect(fake.inRef).toHaveBeenCalledWith('media_ref', ['u1', 'u2', 'u3']);
    expect(fake.inStatus).toHaveBeenCalledWith('status', [
      'pending',
      'generating',
      'ready',
      'publishing',
      'awaiting_approval',
    ]);
    expect([...live]).toEqual(['u1', 'u2']);
  });

  it('keeps an upload live while a waiting post uses it as its thumbnail', async () => {
    const fake = fakeClient(
      { data: [{ media_ref: 'u1' }], error: null },
      {
        data: [{ thumbnail_upload_id: 't1' }, { thumbnail_upload_id: 'u1' }, { thumbnail_upload_id: null }],
        error: null,
      },
    );

    const live = await listLiveUploadIds(fake.client, ['u1', 't1']);

    expect(fake.thumbnailInRef).toHaveBeenCalledWith('thumbnail_upload_id', ['u1', 't1']);
    expect(fake.thumbnailInStatus).toHaveBeenCalledWith('status', [...LIVE_UPLOAD_SLOT_STATUSES]);
    expect([...live].sort()).toEqual(['t1', 'u1']);
  });

  it('never counts a finished post as live', () => {
    expect(LIVE_UPLOAD_SLOT_STATUSES).not.toContain('published');
    expect(LIVE_UPLOAD_SLOT_STATUSES).not.toContain('failed');
    expect(LIVE_UPLOAD_SLOT_STATUSES).not.toContain('cancelled');
    expect(LIVE_UPLOAD_SLOT_STATUSES).not.toContain('expired');
  });

  it('counts an awaiting-approval post as live so its upload survives the sweep', () => {
    expect(LIVE_UPLOAD_SLOT_STATUSES).toContain('awaiting_approval');
  });

  it('skips the query for an empty batch', async () => {
    const fake = fakeClient({ data: [], error: null });

    expect((await listLiveUploadIds(fake.client, [])).size).toBe(0);
    expect(fake.from).not.toHaveBeenCalled();
  });

  it('throws on a database error so the sweep removes nothing', async () => {
    const fake = fakeClient({ data: null, error: { message: 'timeout' } });

    await expect(listLiveUploadIds(fake.client, ['u1'])).rejects.toThrow(
      'Failed to list scheduled upload slots: timeout',
    );
  });

  it('throws on a thumbnail lookup error so the sweep removes nothing', async () => {
    const fake = fakeClient({ data: [], error: null }, { data: null, error: { message: 'thumbnail timeout' } });

    await expect(listLiveUploadIds(fake.client, ['u1'])).rejects.toThrow(
      'Failed to list scheduled upload slots: thumbnail timeout',
    );
  });
});
