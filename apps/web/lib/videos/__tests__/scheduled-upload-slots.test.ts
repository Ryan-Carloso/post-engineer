import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { LIVE_UPLOAD_SLOT_STATUSES, listLiveUploadIds } from '../scheduled-upload-slots';

type QueryResult = { data: unknown; error: { message: string } | null };

const U1 = '00000000-0000-4000-8000-000000000001';
const U2 = '00000000-0000-4000-8000-000000000002';
const U3 = '00000000-0000-4000-8000-000000000003';
const T1 = '00000000-0000-4000-8000-0000000000f1';

function fakeClient(
  media: QueryResult,
  thumbnail: QueryResult = { data: [], error: null },
  primary: QueryResult = { data: [], error: null },
) {
  const inStatus = vi.fn(async () => media);
  const overlaps = vi.fn(() => ({ in: inStatus }));
  const eq = vi.fn(() => ({ overlaps }));
  const thumbnailInStatus = vi.fn(async () => thumbnail);
  const thumbnailInRef = vi.fn(() => ({ in: thumbnailInStatus }));
  const primaryInStatus = vi.fn(async () => primary);
  const primaryInRef = vi.fn(() => ({ in: primaryInStatus }));
  const select = vi.fn((columns: string) => {
    if (columns === 'thumbnail_upload_id') return { in: thumbnailInRef };
    if (columns === 'media_ref') return { in: primaryInRef };
    return { eq };
  });
  const from = vi.fn(() => ({ select }));
  const client = { from } as unknown as SupabaseClient;
  return { client, from, select, eq, overlaps, inStatus, thumbnailInRef, thumbnailInStatus, primaryInRef, primaryInStatus };
}

describe('listLiveUploadIds', () => {
  it('answers the uploads a post that has not finished yet still needs', async () => {
    const fake = fakeClient({
      data: [
        { media_refs: [U1] },
        { media_refs: [U1] },
        { media_refs: [U2] },
        { media_refs: [] },
      ],
      error: null,
    });

    const live = await listLiveUploadIds(fake.client, [U1, U2, U3]);

    expect(fake.from).toHaveBeenCalledWith('scheduled_posts');
    expect(fake.eq).toHaveBeenCalledWith('media_kind', 'upload');
    expect(fake.overlaps).toHaveBeenCalledWith('media_refs', [U1, U2, U3]);
    expect(fake.inStatus).toHaveBeenCalledWith('status', [
      'pending',
      'generating',
      'ready',
      'publishing',
    ]);
    expect([...live]).toEqual([U1, U2]);
  });

  it('keeps every image of a waiting carousel, not only the first one', async () => {
    const fake = fakeClient({ data: [{ media_refs: [U1, U2, U3] }], error: null });

    const live = await listLiveUploadIds(fake.client, [U2, U3]);

    expect(live.has(U2)).toBe(true);
    expect(live.has(U3)).toBe(true);
  });

  it('keeps an upload live while a waiting post uses it as its thumbnail', async () => {
    const fake = fakeClient(
      { data: [{ media_refs: [U1] }], error: null },
      {
        data: [{ thumbnail_upload_id: T1 }, { thumbnail_upload_id: U1 }, { thumbnail_upload_id: null }],
        error: null,
      },
    );

    const live = await listLiveUploadIds(fake.client, [U1, T1]);

    expect(fake.thumbnailInRef).toHaveBeenCalledWith('thumbnail_upload_id', [U1, T1]);
    expect(fake.thumbnailInStatus).toHaveBeenCalledWith('status', [...LIVE_UPLOAD_SLOT_STATUSES]);
    expect([...live].sort()).toEqual([U1, T1]);
  });

  it('keeps an upload live while a waiting post names it only in media_ref', async () => {
    const fake = fakeClient(
      { data: [], error: null },
      { data: [], error: null },
      { data: [{ media_ref: U1 }, { media_ref: null }], error: null },
    );

    const live = await listLiveUploadIds(fake.client, [U1, U2]);

    expect(fake.primaryInRef).toHaveBeenCalledWith('media_ref', [U1, U2]);
    expect(fake.primaryInStatus).toHaveBeenCalledWith('status', [...LIVE_UPLOAD_SLOT_STATUSES]);
    expect([...live]).toEqual([U1]);
  });

  it('never counts a finished post as live', () => {
    expect(LIVE_UPLOAD_SLOT_STATUSES).not.toContain('published');
    expect(LIVE_UPLOAD_SLOT_STATUSES).not.toContain('failed');
    expect(LIVE_UPLOAD_SLOT_STATUSES).not.toContain('cancelled');
    expect(LIVE_UPLOAD_SLOT_STATUSES).not.toContain('expired');
  });

  it('skips the query for an empty batch', async () => {
    const fake = fakeClient({ data: [], error: null });

    expect((await listLiveUploadIds(fake.client, [])).size).toBe(0);
    expect(fake.from).not.toHaveBeenCalled();
  });

  it('throws on a database error so the sweep removes nothing', async () => {
    const fake = fakeClient({ data: null, error: { message: 'timeout' } });

    await expect(listLiveUploadIds(fake.client, [U1])).rejects.toThrow(
      'Failed to list scheduled upload slots: timeout',
    );
  });

  it('throws on a media_ref lookup error so the sweep removes nothing', async () => {
    const fake = fakeClient(
      { data: [], error: null },
      { data: [], error: null },
      { data: null, error: { message: 'media_ref timeout' } },
    );

    await expect(listLiveUploadIds(fake.client, [U1])).rejects.toThrow(
      'Failed to list scheduled upload slots: media_ref timeout',
    );
  });

  it('throws on a thumbnail lookup error so the sweep removes nothing', async () => {
    const fake = fakeClient({ data: [], error: null }, { data: null, error: { message: 'thumbnail timeout' } });

    await expect(listLiveUploadIds(fake.client, [U1])).rejects.toThrow(
      'Failed to list scheduled upload slots: thumbnail timeout',
    );
  });
});
