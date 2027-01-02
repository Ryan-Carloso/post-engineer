import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isUploadReferencedByPost } from '../slot-upload-references';

const UPLOAD = '00000000-0000-4000-8000-0000000000a1';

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
