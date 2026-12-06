import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));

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
  list?: { data: Array<Pick<VideoUploadRow, 'id' | 'storage_path'>> | null; error: QueryError | null };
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
  const inList = vi.fn(() => ({ order: orderList }));
  const lteList = vi.fn(() => ({ in: inList }));
  const selectGet = vi.fn(() => ({ eq: eqGet, lte: lteList }));
  const selectUpdate = vi.fn(async () => ({
    data: options.update?.data ?? null,
    error: options.update?.error ?? null,
  }));
  const eqStatus = vi.fn(() => ({ select: selectUpdate }));
  const eqId = vi.fn(() => ({ eq: eqStatus }));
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
    eqGet,
    eqId,
    eqStatus,
    eqDelete,
    lteList,
    inList,
    orderList,
    limitList,
  };
}

beforeEach(() => {
  vi.mocked(createSupabaseServiceClient).mockReset();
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
      list: { data: [{ id: ROW.id, storage_path: ROW.storage_path }], error: null },
    });
    await expect(createSupabaseVideoUploadStore().listExpired(now, 20)).resolves.toEqual([
      { id: ROW.id, storage_path: ROW.storage_path },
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

  it('answers an empty live-slot lookup without querying', async () => {
    const client = installClient({});
    const times = await createSupabaseVideoUploadStore().listLiveSlotTimes([]);
    expect(times.size).toBe(0);
    expect(client.from).not.toHaveBeenCalled();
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
});
