import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { VideoUploadError } from '@/lib/videos/signed-upload';
import { assertThumbnailNotScheduled, assertUploadNotScheduled } from '@/lib/videos/upload-slot-reference';

interface Recorded {
  table: string;
  filters: Array<[string, string, unknown]>;
  limit: number | null;
}

function fakeClient(
  result: { data: unknown; error: unknown },
  secondResult?: { data: unknown; error: unknown },
): { client: SupabaseClient; recorded: Recorded } {
  const recorded: Recorded = { table: '', filters: [], limit: null };
  let calls = 0;
  let pending: { data: unknown; error: unknown } = result;
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn((column: string, value: unknown) => {
      recorded.filters.push(['eq', column, value]);
      return query;
    }),
    neq: vi.fn((column: string, value: unknown) => {
      recorded.filters.push(['neq', column, value]);
      return query;
    }),
    contains: vi.fn((column: string, value: unknown) => {
      recorded.filters.push(['contains', column, value]);
      return query;
    }),
    limit: vi.fn((count: number) => {
      recorded.limit = count;
      calls += 1;
      pending = calls > 1 && secondResult !== undefined ? secondResult : result;
      return query;
    }),
    then: (resolve: (value: { data: unknown; error: unknown }) => void) => {
      resolve(pending);
    },
  };
  const client = {
    from: vi.fn((table: string) => {
      recorded.table = table;
      return query;
    }),
  };
  return { client: client as unknown as SupabaseClient, recorded };
}

describe('assertUploadNotScheduled', () => {
  it('reads the live slots of this user that reference the upload', async () => {
    const { client, recorded } = fakeClient({ data: [], error: null });
    await expect(assertUploadNotScheduled(client, 'user-1', 'upload-1')).resolves.toBeUndefined();
    expect(recorded.table).toBe('scheduled_posts');
    expect(recorded.filters).toEqual([
      ['eq', 'user_id', 'user-1'],
      ['eq', 'media_kind', 'upload'],
      ['neq', 'status', 'failed'],
      ['eq', 'media_ref', 'upload-1'],
      ['eq', 'user_id', 'user-1'],
      ['eq', 'media_kind', 'upload'],
      ['neq', 'status', 'failed'],
      ['contains', 'media_refs', ['upload-1']],
    ]);
    expect(recorded.limit).toBe(1);
  });

  it('throws 409 VIDEO_UPLOAD_SCHEDULED when a live carousel slot holds the upload as an extra image', async () => {
    const { client } = fakeClient({ data: [], error: null }, { data: [{ id: 'slot-9' }], error: null });
    const thrown = await assertUploadNotScheduled(client, 'user-1', 'upload-1').catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(VideoUploadError);
    expect(thrown).toMatchObject({ status: 409, code: 'VIDEO_UPLOAD_SCHEDULED' });
  });

  it('throws 409 VIDEO_UPLOAD_SCHEDULED when a live slot holds the upload', async () => {
    const { client } = fakeClient({ data: [{ id: 'slot-1' }], error: null });
    const thrown = await assertUploadNotScheduled(client, 'user-1', 'upload-1').catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(VideoUploadError);
    expect(thrown).toMatchObject({ status: 409, code: 'VIDEO_UPLOAD_SCHEDULED' });
  });

  it('throws a plain error when the read fails, never a green light', async () => {
    const { client } = fakeClient({ data: null, error: { message: 'connection reset' } });
    const thrown = await assertUploadNotScheduled(client, 'user-1', 'upload-1').catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).not.toBeInstanceOf(VideoUploadError);
    expect((thrown as Error).message).toBe('scheduled upload lookup failed: connection reset');
  });
});

describe('assertThumbnailNotScheduled', () => {
  it('reads the slots of this user that already hold the thumbnail upload, except failed ones', async () => {
    const { client, recorded } = fakeClient({ data: [], error: null });
    await expect(assertThumbnailNotScheduled(client, 'user-1', 'thumb-1')).resolves.toBeUndefined();
    expect(recorded.table).toBe('scheduled_posts');
    expect(recorded.filters).toEqual([
      ['eq', 'user_id', 'user-1'],
      ['eq', 'thumbnail_upload_id', 'thumb-1'],
      ['neq', 'status', 'failed'],
    ]);
    expect(recorded.limit).toBe(1);
  });

  it('throws 409 VIDEO_UPLOAD_SCHEDULED naming the field when a slot holds the thumbnail', async () => {
    const { client } = fakeClient({ data: [{ id: 'slot-1' }], error: null });
    const thrown = await assertThumbnailNotScheduled(client, 'user-1', 'thumb-1').catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(VideoUploadError);
    expect(thrown).toMatchObject({ status: 409, code: 'VIDEO_UPLOAD_SCHEDULED' });
    expect((thrown as Error).message).toContain('thumbnailUploadId: ');
  });

  it('throws a plain error when the read fails, never a green light', async () => {
    const { client } = fakeClient({ data: null, error: { message: 'connection reset' } });
    const thrown = await assertThumbnailNotScheduled(client, 'user-1', 'thumb-1').catch((error: unknown) => error);
    expect(thrown).not.toBeInstanceOf(VideoUploadError);
    expect((thrown as Error).message).toBe('scheduled thumbnail lookup failed: connection reset');
  });
});

