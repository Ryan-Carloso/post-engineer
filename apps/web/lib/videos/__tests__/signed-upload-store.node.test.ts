import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));

const syncMediaExpiry = vi.hoisted(() => vi.fn(async () => 'scheduled'));
vi.mock('@/lib/dispatch/media-expiry', () => ({ syncMediaExpiry }));

import { createSupabaseServiceClient } from '@/lib/supabase/service';
import {
  createSupabaseVideoUploadStore,
  type VideoUploadRow,
} from '../signed-upload';

const ROW: VideoUploadRow = {
  id: 'upload-1',
  user_id: 'user-1',
  storage_path: 'user-1/direct-uploads/upload-1.mp4',
  declared_content_type: 'video/mp4',
  detected_content_type: null,
  size_bytes: 10,
  status: 'pending',
  expires_at: '2026-11-12T00:15:00.000Z',
  created_at: '2026-11-12T00:00:00.000Z',
  consumed_at: null,
};

interface QueryError {
  message: string;
}

function installClient(options: {
  insertError?: QueryError | null;
  get?: { data: VideoUploadRow | null; error: QueryError | null };
  update?: { data: unknown[] | null; error: QueryError | null };
  deleteError?: QueryError | null;
  list?: {
    data: Array<Pick<VideoUploadRow, 'id' | 'storage_path' | 'status' | 'expires_at'>> | null;
    error: QueryError | null;
  };
}) {
  const insert = vi.fn(async () => ({ error: options.insertError ?? null }));
  const maybeSingle = vi.fn(async () => ({
    data: options.get?.data ?? null,
    error: options.get?.error ?? null,
  }));
  const eqGet = vi.fn(() => ({ maybeSingle }));
  const limitList = vi.fn(async () => ({
    data: options.list?.data ?? null,
    error: options.list?.error ?? null,
  }));
  const orderList = vi.fn(() => ({ limit: limitList }));
  const eqList = vi.fn(() => ({ order: orderList }));
  const inList = vi.fn(() => ({ order: orderList, eq: eqList }));
  const lteList = vi.fn(() => ({ in: inList }));
  const selectGet = vi.fn(() => ({ eq: eqGet, lte: lteList }));
  const selectUpdate = vi.fn(async () => ({
    data: options.update?.data ?? null,
    error: options.update?.error ?? null,
  }));
  const eqExpiry = vi.fn(() => ({ select: selectUpdate }));
  const eqStatus = vi.fn(() => ({ select: selectUpdate, eq: eqExpiry }));
  const inClaim = vi.fn(() => ({ select: selectUpdate }));
  const lteClaim = vi.fn(() => ({ in: inClaim }));
  const eqId = vi.fn(() => ({ eq: eqStatus, lte: lteClaim }));
  const update = vi.fn(() => ({ eq: eqId }));
  const eqDelete = vi.fn(async () => ({ error: options.deleteError ?? null }));
  const removeRow = vi.fn(() => ({ eq: eqDelete }));
  const from = vi.fn(() => ({ insert, select: selectGet, update, delete: removeRow }));

  vi.mocked(createSupabaseServiceClient).mockReturnValue({
    from,
  } as never);

  return {
    from,
    insert,
    eqExpiry,
    eqGet,
    eqId,
    eqStatus,
    update,
    lteClaim,
    inClaim,
    eqDelete,
    lteList,
    inList,
    eqList,
    orderList,
    limitList,
  };
}

beforeEach(() => {
  vi.mocked(createSupabaseServiceClient).mockReset();
  syncMediaExpiry.mockClear();
});

describe('createSupabaseVideoUploadStore', () => {
  it('inserts a row', async () => {
    const client = installClient({});
    const store = createSupabaseVideoUploadStore();
    await expect(store.insertUpload(ROW)).resolves.toEqual(ROW);
    expect(client.from).toHaveBeenCalledWith('video_uploads');
    expect(client.insert).toHaveBeenCalledWith(ROW);

  });

  it('surfaces an insert database error', async () => {
    const client = installClient({ insertError: { message: 'dup' } });
    await expect(createSupabaseVideoUploadStore().insertUpload(ROW)).rejects.toThrow(
      'Failed to record the video upload: dup',
    );
    expect(client.from).toHaveBeenCalledWith('video_uploads');
    expect(client.insert).toHaveBeenCalledWith(ROW);
  });

  it('loads a row and an empty result', async () => {
    const found = installClient({ get: { data: ROW, error: null } });
    await expect(createSupabaseVideoUploadStore().getUpload(ROW.id)).resolves.toEqual(ROW);
    expect(found.eqGet).toHaveBeenCalledWith('id', ROW.id);

    const empty = installClient({ get: { data: null, error: null } });
    await expect(createSupabaseVideoUploadStore().getUpload(ROW.id)).resolves.toBeNull();
    expect(empty.eqGet).toHaveBeenCalledWith('id', ROW.id);

  });

  it('surfaces a load database error', async () => {
    const client = installClient({ get: { data: null, error: { message: 'down' } } });
    await expect(createSupabaseVideoUploadStore().getUpload(ROW.id)).rejects.toThrow(
      'Failed to load the video upload: down',
    );
    expect(client.eqGet).toHaveBeenCalledWith('id', ROW.id);
  });

  it('reports whether the conditional update changed a row', async () => {
    const updated = installClient({ update: { data: [{ id: ROW.id }], error: null } });
    const store = createSupabaseVideoUploadStore();
    await expect(store.updateUpload(ROW.id, 'pending', { status: 'ready' })).resolves.toBe(true);
    expect(updated.eqId).toHaveBeenCalledWith('id', ROW.id);
    expect(updated.eqStatus).toHaveBeenCalledWith('status', 'pending');

    installClient({ update: { data: [], error: null } });
    await expect(createSupabaseVideoUploadStore().updateUpload(ROW.id, 'ready', { status: 'consumed' })).resolves.toBe(
      false,
    );

    installClient({ update: { data: null, error: null } });
    await expect(createSupabaseVideoUploadStore().updateUpload(ROW.id, 'ready', { status: 'consumed' })).resolves.toBe(
      false,
    );

  });

  it('surfaces an update database error', async () => {
    const client = installClient({ update: { data: null, error: { message: 'locked' } } });
    await expect(createSupabaseVideoUploadStore().updateUpload(ROW.id, 'ready', { status: 'consumed' })).rejects.toThrow(
      'Failed to update the video upload: locked',
    );
    expect(client.eqId).toHaveBeenCalledWith('id', ROW.id);
    expect(client.eqStatus).toHaveBeenCalledWith('status', 'ready');
  });

  it('lists expired pending and ready rows and an empty result', async () => {
    const now = new Date('2026-11-12T01:00:00.000Z');
    const listed = installClient({
      list: {
        data: [{ id: ROW.id, storage_path: ROW.storage_path, status: ROW.status, expires_at: ROW.expires_at }],
        error: null,
      },
    });
    await expect(createSupabaseVideoUploadStore().listExpired(now, 20)).resolves.toEqual([
      { id: ROW.id, storage_path: ROW.storage_path, status: ROW.status, expires_at: ROW.expires_at },
    ]);
    expect(listed.lteList).toHaveBeenCalledWith('expires_at', now.toISOString());
    expect(listed.inList).toHaveBeenCalledWith('status', ['pending', 'ready']);
    expect(listed.orderList).toHaveBeenCalledWith('expires_at', { ascending: true });
    expect(listed.limitList).toHaveBeenCalledWith(20);

    const empty = installClient({ list: { data: null, error: null } });
    await expect(createSupabaseVideoUploadStore().listExpired(now, 5)).resolves.toEqual([]);
    expect(empty.limitList).toHaveBeenCalledWith(5);

  });

  it('surfaces a list database error', async () => {
    const now = new Date('2026-11-12T01:00:00.000Z');
    const client = installClient({ list: { data: null, error: { message: 'scan failed' } } });
    await expect(createSupabaseVideoUploadStore().listExpired(now, 5)).rejects.toThrow(
      'Failed to list expired video uploads: scan failed',
    );
    expect(client.lteList).toHaveBeenCalledWith('expires_at', now.toISOString());
    expect(client.inList).toHaveBeenCalledWith('status', ['pending', 'ready']);
  });

  it('answers an empty live-post lookup without querying', async () => {
    const client = installClient({});
    const live = await createSupabaseVideoUploadStore().listLiveUploadIds([]);
    expect(live.size).toBe(0);
    expect(client.from).not.toHaveBeenCalled();
  });

  it('asks the posts whether one still points at the upload', async () => {
    const uploadId = '00000000-0000-4000-8000-0000000000a1';
    const limit = vi.fn(async () => ({ data: [{ id: 'post-1' }], error: null }));
    const or = vi.fn(() => ({ limit }));
    const from = vi.fn(() => ({ select: () => ({ or }) }));
    vi.mocked(createSupabaseServiceClient).mockReturnValue({ from } as never);
    await expect(createSupabaseVideoUploadStore().isReferencedByPost(uploadId)).resolves.toBe(true);
    expect(from).toHaveBeenCalledWith('scheduled_posts');
    expect(or).toHaveBeenCalledWith(expect.stringContaining(`media_ref.eq.${uploadId}`));
  });

  it('updates only a row that still has the expiry it was read with', async () => {
    const client = installClient({ update: { data: [], error: null } });
    const store = createSupabaseVideoUploadStore();
    await expect(store.updateUpload(ROW.id, 'pending', { status: 'ready' }, ROW.expires_at)).resolves.toBe(false);
    expect(client.eqExpiry).toHaveBeenCalledExactlyOnceWith('expires_at', ROW.expires_at);
  });

  it('claims only an upload that is still expired, and sets the alarm for a retry', async () => {
    const now = new Date('2026-11-12T01:00:00.000Z');
    const retryAt = '2026-11-12T01:10:00.000Z';
    const client = installClient({ update: { data: [{ id: ROW.id }], error: null } });
    await expect(createSupabaseVideoUploadStore().claimExpiredUpload(ROW.id, now)).resolves.toBe(true);
    expect(client.update).toHaveBeenCalledWith({ status: 'pending', expires_at: '1970-01-01T00:00:00.000Z' });
    expect(client.eqId).toHaveBeenCalledWith('id', ROW.id);
    expect(client.lteClaim).toHaveBeenCalledWith('expires_at', now.toISOString());
    expect(client.inClaim).toHaveBeenCalledWith('status', ['pending', 'ready']);
    expect(syncMediaExpiry).toHaveBeenCalledExactlyOnceWith('video_upload', ROW.id, retryAt);

    syncMediaExpiry.mockClear();
    installClient({ update: { data: [], error: null } });
    await expect(createSupabaseVideoUploadStore().claimExpiredUpload(ROW.id, now)).resolves.toBe(false);
    expect(syncMediaExpiry).not.toHaveBeenCalled();
    installClient({ update: { data: null, error: { message: 'busy' } } });
    await expect(createSupabaseVideoUploadStore().claimExpiredUpload(ROW.id, now)).rejects.toThrow(
      'Failed to claim the expired video upload: busy',
    );
  });

  it('deletes a row', async () => {
    const client = installClient({});
    await expect(createSupabaseVideoUploadStore().deleteUpload(ROW.id)).resolves.toBeUndefined();
    expect(client.eqDelete).toHaveBeenCalledWith('id', ROW.id);

  });

  it('surfaces a delete database error', async () => {
    const client = installClient({ deleteError: { message: 'gone' } });
    await expect(createSupabaseVideoUploadStore().deleteUpload(ROW.id)).rejects.toThrow(
      'Failed to remove the video upload: gone',
    );
    expect(client.from).toHaveBeenCalledWith('video_uploads');
    expect(client.eqDelete).toHaveBeenCalledWith('id', ROW.id);
  });

  it('sets the upload alarm at its expiry after an insert, and none after a failed insert', async () => {
    installClient({});
    await createSupabaseVideoUploadStore().insertUpload(ROW);
    expect(syncMediaExpiry).toHaveBeenCalledWith('video_upload', ROW.id, ROW.expires_at);

    syncMediaExpiry.mockClear();
    installClient({ insertError: { message: 'dup' } });
    await expect(createSupabaseVideoUploadStore().insertUpload(ROW)).rejects.toThrow();
    expect(syncMediaExpiry).not.toHaveBeenCalled();
  });

  it('moves the upload alarm only when an update changed expires_at', async () => {
    const expiresAt = '2026-11-20T00:00:00.000Z';
    installClient({ update: { data: [{ id: ROW.id }], error: null } });
    await createSupabaseVideoUploadStore().updateUpload(ROW.id, 'ready', { expires_at: expiresAt });
    expect(syncMediaExpiry).toHaveBeenCalledWith('video_upload', ROW.id, expiresAt);

    syncMediaExpiry.mockClear();
    installClient({ update: { data: [{ id: ROW.id }], error: null } });
    await createSupabaseVideoUploadStore().updateUpload(ROW.id, 'ready', { status: 'consumed' });
    installClient({ update: { data: [], error: null } });
    await createSupabaseVideoUploadStore().updateUpload(ROW.id, 'ready', { expires_at: expiresAt });
    expect(syncMediaExpiry).not.toHaveBeenCalled();
  });

  it('narrows the expired list to one upload with the same conditions', async () => {
    const now = new Date('2026-11-12T01:00:00.000Z');
    const listed = installClient({ list: { data: [], error: null } });
    await createSupabaseVideoUploadStore().listExpired(now, 1, ROW.id);
    expect(listed.lteList).toHaveBeenCalledWith('expires_at', now.toISOString());
    expect(listed.inList).toHaveBeenCalledWith('status', ['pending', 'ready']);
    expect(listed.eqList).toHaveBeenCalledWith('id', ROW.id);
    expect(listed.limitList).toHaveBeenCalledWith(1);
  });
});
