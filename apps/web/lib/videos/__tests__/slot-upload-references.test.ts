import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hasMissingUploadMedia, isUploadReferencedByPost } from '../slot-upload-references';

const UPLOAD = '00000000-0000-4000-8000-0000000000a1';
const UPLOAD_2 = '00000000-0000-4000-8000-0000000000a2';

function fakeClient(result: { data: unknown[] | null; error: { message: string } | null }) {
  const limit = vi.fn(async () => result);
  const or = vi.fn(() => ({ limit }));
  const select = vi.fn(() => ({ or }));
  const from = vi.fn(() => ({ select }));
  return { client: { from } as unknown as SupabaseClient, from, or };
}

describe('isUploadReferencedByPost', () => {
  it.each([
    [[{ id: 's1' }], true],
    [[], false],
  ])('answers from the posts that point at the upload, whatever their status: %j', async (data, referenced) => {
    const fake = fakeClient({ data, error: null });
    await expect(isUploadReferencedByPost(fake.client, UPLOAD)).resolves.toBe(referenced);
    expect(fake.from).toHaveBeenCalledWith('scheduled_posts');
    expect(fake.or).toHaveBeenCalledWith(
      `media_ref.eq.${UPLOAD},thumbnail_upload_id.eq.${UPLOAD},media_refs.cs.{${UPLOAD}}`,
    );
  });

  it('counts an id that is not a UUID as referenced, without a query', async () => {
    const fake = fakeClient({ data: [], error: null });
    await expect(isUploadReferencedByPost(fake.client, 'x),status.eq.ready')).resolves.toBe(true);
    expect(fake.from).not.toHaveBeenCalled();
  });

  it('fails when the posts cannot be read', async () => {
    const fake = fakeClient({ data: null, error: { message: 'db down' } });
    await expect(isUploadReferencedByPost(fake.client, UPLOAD)).rejects.toThrow('Failed to read the posts of the upload: db down');
  });
});

describe('hasMissingUploadMedia', () => {
  function uploadClient(rows: Array<{ id: string }>, error: { message: string } | null = null) {
    const eq = vi.fn(async () => ({ data: rows, error }));
    const inRefs = vi.fn(() => ({ eq }));
    const select = vi.fn(() => ({ in: inRefs }));
    const from = vi.fn(() => ({ select }));
    return { client: { from } as unknown as SupabaseClient, from, inRefs, eq };
  }

  it('is true when a later carousel upload row is gone', async () => {
    const fake = uploadClient([{ id: UPLOAD }]);
    await expect(
      hasMissingUploadMedia(fake.client, 'user-1', {
        media_kind: 'upload',
        media_ref: UPLOAD,
        media_refs: [UPLOAD, UPLOAD_2],
      }),
    ).resolves.toBe(true);
    expect(fake.from).toHaveBeenCalledWith('video_uploads');
    expect(fake.inRefs).toHaveBeenCalledWith('id', [UPLOAD, UPLOAD_2]);
    expect(fake.eq).toHaveBeenCalledWith('user_id', 'user-1');
  });

  it('is false when every referenced upload row exists', async () => {
    const fake = uploadClient([{ id: UPLOAD }, { id: UPLOAD_2 }]);
    await expect(
      hasMissingUploadMedia(fake.client, 'user-1', {
        media_kind: 'upload',
        media_ref: UPLOAD,
        media_refs: [UPLOAD, UPLOAD_2],
      }),
    ).resolves.toBe(false);
  });

  it('falls back to media_ref when media_refs is empty', async () => {
    const fake = uploadClient([]);
    await expect(
      hasMissingUploadMedia(fake.client, 'user-1', { media_kind: 'upload', media_ref: UPLOAD, media_refs: [] }),
    ).resolves.toBe(true);
    expect(fake.inRefs).toHaveBeenCalledWith('id', [UPLOAD]);
  });

  it('never queries for text or image media', async () => {
    const fake = uploadClient([]);
    await expect(
      hasMissingUploadMedia(fake.client, 'user-1', { media_kind: 'text', media_ref: null, media_refs: [] }),
    ).resolves.toBe(false);
    expect(fake.from).not.toHaveBeenCalled();
  });

  it('fails when the uploads cannot be read', async () => {
    const fake = uploadClient([], { message: 'db down' });
    await expect(
      hasMissingUploadMedia(fake.client, 'user-1', { media_kind: 'upload', media_ref: UPLOAD, media_refs: [UPLOAD] }),
    ).rejects.toThrow('Failed to read the uploads of the post: db down');
  });
});
