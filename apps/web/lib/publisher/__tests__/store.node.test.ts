import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));

vi.mock('@/lib/storage/r2-objects', () => ({
  deleteR2Object: vi.fn(async () => undefined),
  getR2Object: vi.fn(async () => null),
  headR2Object: vi.fn(async () => null),
  presignR2Put: vi.fn(),
  readR2ObjectStart: vi.fn(),
}));

import type { SupabaseClient } from '@supabase/supabase-js';
import { PublisherStoreError, createPublisherStore } from '@/lib/publisher/store';
import { deleteR2Object } from '@/lib/storage/r2-objects';
import { StorageNotFoundError } from '@/lib/publisher/store-types';
import { NOW } from './helpers';

interface Fake {
  rpc: ReturnType<typeof vi.fn>;
  from: ReturnType<typeof vi.fn>;
  storage: { from: ReturnType<typeof vi.fn> };
}

function fake(overrides: Partial<Fake> = {}): SupabaseClient {
  const client: Fake = {
    rpc: vi.fn(async () => ({ data: null, error: null })),
    from: vi.fn(),
    storage: { from: vi.fn() },
    ...overrides,
  };
  return client as unknown as SupabaseClient;
}

describe('claimNextSlot', () => {
  it('calls the claim rpc with the instant and the lease and parses the row', async () => {
    const rpc = vi.fn(async () => ({ data: { id: 'slot-1', resumed: true, schedules: { providers: ['youtube'] } }, error: null }));
    const slot = await createPublisherStore(fake({ rpc })).claimNextSlot(NOW, 1800);
    expect(rpc).toHaveBeenCalledWith('claim_next_publish_slot', { p_now: NOW.toISOString(), p_lease: '1800 seconds' });
    expect(slot).toMatchObject({ id: 'slot-1', resumed: true });
  });

  it('returns null when nothing is due', async () => {
    expect(await createPublisherStore(fake()).claimNextSlot(NOW, 1800)).toBeNull();
  });

  it('throws a tagged, scrubbed error when the rpc fails', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'connect failed https://user:secret@db.internal/postgres' } }));
    const run = createPublisherStore(fake({ rpc })).claimNextSlot(NOW, 1800);
    await expect(run).rejects.toThrow(PublisherStoreError);
    await expect(run).rejects.toThrow('[publisher-store] claim_next_publish_slot failed: connect failed https://[redacted]@db.internal/postgres');
  });

  it('rejects a malformed row instead of publishing it', async () => {
    const rpc = vi.fn(async () => ({ data: { title: 'no id' }, error: null }));
    await expect(createPublisherStore(fake({ rpc })).claimNextSlot(NOW, 1800)).rejects.toThrow('without an id');
  });
});

describe('expireInactiveReadySlots', () => {
  it('maps the expired rows and ignores junk', async () => {
    const rpc = vi.fn(async () => ({
      data: [{ id: 'a', user_id: 'u', media_kind: 'upload', media_ref: 'r' }, { id: 7 }, 'x', { id: 'b' }],
      error: null,
    }));
    const expired = await createPublisherStore(fake({ rpc })).expireInactiveReadySlots(NOW);
    expect(rpc).toHaveBeenCalledWith('expire_inactive_ready_slots', { p_now: NOW.toISOString(), p_limit: 100 });
    expect(expired).toEqual([
      { id: 'a', userId: 'u', mediaKind: 'upload', mediaRef: 'r' },
      { id: 'b', userId: null, mediaKind: null, mediaRef: null },
    ]);
  });

  it('returns an empty list for a non-list answer and throws on an rpc error', async () => {
    expect(await createPublisherStore(fake()).expireInactiveReadySlots(NOW)).toEqual([]);
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'nope' } }));
    await expect(createPublisherStore(fake({ rpc })).expireInactiveReadySlots(NOW)).rejects.toThrow('expire_inactive_ready_slots failed: nope');
  });
});

describe('personaBoundAccounts', () => {
  function bindingClient(result: { data: unknown; error: { message: string } | null }) {
    const eq = vi.fn(async () => result);
    const select = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ select }));
    return { client: fake({ from }), from, select, eq };
  }

  it('groups the bound account ids per provider and skips malformed rows', async () => {
    const { client, from, select, eq } = bindingClient({
      data: [
        { provider: 'youtube', provider_account_id: 'yt-1' },
        { provider: 'youtube', provider_account_id: 'yt-2' },
        { provider: 'bluesky', provider_account_id: '' },
        { provider: 7, provider_account_id: 'x' },
      ],
      error: null,
    });
    expect(await createPublisherStore(client).personaBoundAccounts('per-1')).toEqual({ youtube: ['yt-1', 'yt-2'] });
    expect(from).toHaveBeenCalledWith('persona_default_accounts');
    expect(select).toHaveBeenCalledWith('provider, provider_account_id');
    expect(eq).toHaveBeenCalledWith('persona_id', 'per-1');
  });

  it('returns an empty binding for no rows and throws on an error', async () => {
    expect(await createPublisherStore(bindingClient({ data: null, error: null }).client).personaBoundAccounts('p')).toEqual({});
    await expect(
      createPublisherStore(bindingClient({ data: null, error: { message: 'db down' } }).client).personaBoundAccounts('p'),
    ).rejects.toThrow('persona_default_accounts read failed: db down');
  });
});

describe('updateSlot', () => {
  it('updates the slot by id and throws on an error', async () => {
    const eq = vi.fn(async () => ({ error: null }));
    const update = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ update }));
    await createPublisherStore(fake({ from })).updateSlot('slot-1', { status: 'failed' });
    expect(from).toHaveBeenCalledWith('scheduled_posts');
    expect(update).toHaveBeenCalledWith({ status: 'failed' });
    expect(eq).toHaveBeenCalledWith('id', 'slot-1');

    const failing = vi.fn(() => ({ update: () => ({ eq: async () => ({ error: { message: 'rls' } }) }) }));
    await expect(createPublisherStore(fake({ from: failing })).updateSlot('s', {})).rejects.toThrow('scheduled_posts update failed: rls');
  });
});

describe('getSlotMediaClaimedAt', () => {
  it('reads the slot claim stamp, returning null when the slot is missing', async () => {
    const maybeSingle = vi.fn(async (): Promise<{ data: unknown; error: { message: string } | null }> => ({
      data: { media_claimed_at: NOW.toISOString() },
      error: null,
    }));
    const eq = vi.fn(() => ({ maybeSingle }));
    const select = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ select }));
    expect(await createPublisherStore(fake({ from })).getSlotMediaClaimedAt('slot-1')).toBe(NOW.toISOString());
    expect(from).toHaveBeenCalledWith('scheduled_posts');
    expect(select).toHaveBeenCalledWith('media_claimed_at');
    expect(eq).toHaveBeenCalledWith('id', 'slot-1');
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect(await createPublisherStore(fake({ from })).getSlotMediaClaimedAt('slot-1')).toBeNull();
    maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'down' } });
    await expect(createPublisherStore(fake({ from })).getSlotMediaClaimedAt('slot-1')).rejects.toThrow('scheduled_posts read failed: down');
  });
});

describe('video uploads', () => {
  const row = { id: 'up-1', user_id: 'u', status: 'ready', storage_path: 'u/up-1.mp4', declared_content_type: 'video/mp4', detected_content_type: null, size_bytes: 12, consumed_at: null };

  it('reads one upload by id, returning null when it is missing', async () => {
    const maybeSingle = vi.fn(async (): Promise<{ data: unknown; error: { message: string } | null }> => ({ data: row, error: null }));
    const eq = vi.fn(() => ({ maybeSingle }));
    const from = vi.fn(() => ({ select: () => ({ eq }) }));
    expect(await createPublisherStore(fake({ from })).getVideoUpload('up-1')).toEqual({ ...row, detected_content_type: null });
    expect(eq).toHaveBeenCalledWith('id', 'up-1');
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect(await createPublisherStore(fake({ from })).getVideoUpload('up-1')).toBeNull();
    maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'down' } });
    await expect(createPublisherStore(fake({ from })).getVideoUpload('up-1')).rejects.toThrow('video_uploads read failed: down');
  });

  function claimClient(result: { data: unknown; error: { message: string } | null }) {
    const select = vi.fn(async () => result);
    const eqStatus = vi.fn(() => ({ select }));
    const eqId = vi.fn(() => ({ eq: eqStatus }));
    const update = vi.fn(() => ({ eq: eqId }));
    return { client: fake({ from: vi.fn(() => ({ update })) }), update, eqId, eqStatus };
  }

  it('claims only a ready upload and returns the consumed row, null when the claim is lost', async () => {
    const won = claimClient({ data: [{ ...row, status: 'consumed', consumed_at: NOW.toISOString() }], error: null });
    const claimed = await createPublisherStore(won.client).claimVideoUpload('up-1', NOW);
    expect(won.update).toHaveBeenCalledWith({ status: 'consumed', consumed_at: NOW.toISOString() });
    expect(won.eqId).toHaveBeenCalledWith('id', 'up-1');
    expect(won.eqStatus).toHaveBeenCalledWith('status', 'ready');
    expect(claimed).toMatchObject({ status: 'consumed', consumed_at: NOW.toISOString() });

    expect(await createPublisherStore(claimClient({ data: [], error: null }).client).claimVideoUpload('up-1', NOW)).toBeNull();
    expect(await createPublisherStore(claimClient({ data: null, error: null }).client).claimVideoUpload('up-1', NOW)).toBeNull();
    await expect(
      createPublisherStore(claimClient({ data: null, error: { message: 'down' } }).client).claimVideoUpload('up-1', NOW),
    ).rejects.toThrow('video_uploads claim failed: down');
  });
});

describe('storage', () => {
  function storageClient(bucket: Record<string, unknown>) {
    const from = vi.fn(() => bucket);
    return { client: fake({ storage: { from } }), from };
  }

  it('downloads an object as bytes from the named bucket', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])]);
    const { client, from } = storageClient({ download: vi.fn(async () => ({ data: blob, error: null })) });
    const bytes = await createPublisherStore(client).downloadStorageObject('uploads', 'u/a.mp4');
    expect(from).toHaveBeenCalledWith('uploads');
    expect([...bytes]).toEqual([1, 2, 3]);
  });

  it.each([
    [{ message: 'Object not found' }],
    [{ message: 'x', status: 404 }],
    [{ message: 'x', statusCode: '404' }],
  ])('maps %j to a not-found error', async (error) => {
    const { client } = storageClient({ download: vi.fn(async () => ({ data: null, error })) });
    await expect(createPublisherStore(client).downloadStorageObject('videos', 'p')).rejects.toThrow(StorageNotFoundError);
  });

  it('throws a tagged error for any other download failure', async () => {
    const { client } = storageClient({ download: vi.fn(async () => ({ data: null, error: { message: 'service unavailable', status: 503 } })) });
    await expect(createPublisherStore(client).downloadStorageObject('videos', 'p')).rejects.toThrow('storage download failed: service unavailable');
  });

  it('reports whether an image object was removed without throwing', async () => {
    const remove = vi.fn(async () => ({ error: null }));
    const { client } = storageClient({ remove });
    expect(await createPublisherStore(client).removeStorageObject('uploads', 'u/a.jpg')).toBe(true);
    expect(remove).toHaveBeenCalledWith(['u/a.jpg']);
    const failing = storageClient({ remove: vi.fn(async () => ({ error: { message: 'gone' } })) });
    expect(await createPublisherStore(failing.client).removeStorageObject('uploads', 'p')).toBe(false);
  });

  it('removes a video upload from R2 and from the legacy bucket', async () => {
    const remove = vi.fn(async () => ({ error: null }));
    const { client, from } = storageClient({ remove });
    expect(await createPublisherStore(client).removeStorageObject('videos', 'u/a.mp4')).toBe(true);
    expect(deleteR2Object).toHaveBeenCalledWith('u/a.mp4');
    expect(from).toHaveBeenCalledWith('videos');
    expect(remove).toHaveBeenCalledWith(['u/a.mp4']);

    vi.mocked(deleteR2Object).mockRejectedValueOnce(new Error('r2 down'));
    expect(await createPublisherStore(client).removeStorageObject('videos', 'u/a.mp4')).toBe(false);
  });

  it('opens a video upload still held by the legacy bucket and maps a missing one', async () => {
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1, 2, 3])));
    try {
      const { client } = storageClient({
        createSignedUrl: vi.fn(async () => ({ data: { signedUrl: 'https://legacy.test/signed' }, error: null })),
      });
      const file = await createPublisherStore(client).openVideoUpload('u/a.mp4', 10);
      expect(file.blob.size).toBe(3);
    } finally {
      vi.unstubAllGlobals();
    }

    const gone = storageClient({ createSignedUrl: vi.fn(async () => ({ data: null, error: { message: 'Object not found' } })) });
    await expect(createPublisherStore(gone.client).openVideoUpload('u/a.mp4', 10)).rejects.toThrow(StorageNotFoundError);
  });
});

function storedClient(buckets: Record<string, Record<string, unknown>>) {
  const from = vi.fn((bucket: string) => buckets[bucket] ?? {});
  return { client: fake({ storage: { from } }), from };
}

describe('stored media helpers', () => {
  const MP4_BLOB = new Blob([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1, 2, 3])]);

  it('inspects a legacy video upload with a bounded ranged read and reports a missing one as null', async () => {
    const fetched: Array<{ method: string; range: string | null }> = [];
    vi.stubGlobal(
      'fetch',
      async (input: Request | string, init?: RequestInit) => {
        const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
        const rangeHeader = new Headers(init?.headers).get('range') ?? (input instanceof Request ? input.headers.get('range') : null);
        fetched.push({ method, range: rangeHeader });
        if (method === 'HEAD') {
          return new Response(null, { status: 200, headers: { 'content-length': String(MP4_BLOB.size) } });
        }
        return new Response(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1, 2, 3]).slice(0, 16), {
          status: 206,
          headers: { 'content-range': `bytes 0-15/${MP4_BLOB.size}` },
        });
      },
    );
    try {
      const present = storedClient({
        videos: {
          createSignedUrl: vi.fn(async () => ({ data: { signedUrl: 'https://legacy.test/signed' }, error: null })),
          download: vi.fn(async () => {
            throw new Error('download must not be called by the ranged inspect');
          }),
        },
      });
      const facts = await createPublisherStore(present.client).inspectVideoUpload!('u/a.mp4');
      expect(facts?.sizeBytes).toBe(MP4_BLOB.size);
      expect(facts?.header.subarray(4, 8).toString('latin1')).toBe('ftyp');
      expect(fetched).toContainEqual({ method: 'HEAD', range: null });
      expect(fetched.some((call) => call.range !== null)).toBe(true);

      const gone = storedClient({
        videos: { createSignedUrl: vi.fn(async () => ({ data: null, error: { message: 'Object not found' } })) },
      });
      expect(await createPublisherStore(gone.client).inspectVideoUpload!('u/a.mp4')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('signs stored media URLs in both buckets and rejects an unsupported bucket', async () => {
    const videos = { createSignedUrl: vi.fn(async () => ({ data: { signedUrl: 'https://legacy.test/videos' }, error: null })) };
    const uploads = { createSignedUrl: vi.fn(async () => ({ data: { signedUrl: 'https://legacy.test/uploads' }, error: null })) };
    const { client, from } = storedClient({ videos, uploads });
    const store = createPublisherStore(client);
    await expect(store.signStoredMediaUrl!('videos', 'u/a.mp4', 3600)).resolves.toBe('https://legacy.test/videos');
    expect(from).toHaveBeenNthCalledWith(1, 'videos');
    expect(videos.createSignedUrl).toHaveBeenCalledWith('u/a.mp4', 3600);
    expect(uploads.createSignedUrl).not.toHaveBeenCalled();
    await expect(store.signStoredMediaUrl!('uploads', 'scheduled-media/u1/img.jpg', 3600)).resolves.toBe('https://legacy.test/uploads');
    expect(from).toHaveBeenNthCalledWith(2, 'uploads');
    expect(uploads.createSignedUrl).toHaveBeenCalledWith('scheduled-media/u1/img.jpg', 3600);
    expect(videos.createSignedUrl).toHaveBeenCalledTimes(1);
    await expect(store.signStoredMediaUrl!('secrets', 'u/a.mp4', 3600)).rejects.toThrow(/unsupported bucket/);
  });

  it('heads an uploads object through the legacy listing when R2 misses', async () => {
    const list = vi.fn(async () => ({ data: [{ name: 'img.jpg', metadata: { size: 777 } }], error: null }));
    const { client, from } = storedClient({ uploads: { list } });
    const head = await createPublisherStore(client).headStorageObject!('uploads', 'scheduled-media/u1/img.jpg');
    expect(head).toEqual({ sizeBytes: 777 });
    expect(from).toHaveBeenCalledWith('uploads');
    expect(list).toHaveBeenCalledWith('scheduled-media/u1', { search: 'img.jpg', limit: 100 });

    const { client: siblingClient } = storedClient({
      uploads: {
        list: vi.fn(async () => ({
          data: [
            { name: 'img.jpg.bak', metadata: { size: 1 } },
            { name: 'img.jpg', metadata: { size: 777 } },
          ],
          error: null,
        })),
      },
    });
    expect(await createPublisherStore(siblingClient).headStorageObject!('uploads', 'scheduled-media/u1/img.jpg')).toEqual({
      sizeBytes: 777,
    });

    const missing = storedClient({ uploads: { list: vi.fn(async () => ({ data: [], error: null })) } });
    expect(await createPublisherStore(missing.client).headStorageObject!('uploads', 'scheduled-media/u1/img.jpg')).toBeNull();
  });

  it('heads a videos object through inspect and rejects an unsupported bucket', async () => {
    vi.stubGlobal(
      'fetch',
      async () => new Response(MP4_BLOB, { status: 200, headers: { 'content-length': String(MP4_BLOB.size) } }),
    );
    const present = storedClient({
      videos: { createSignedUrl: vi.fn(async () => ({ data: { signedUrl: 'https://legacy.test/signed' }, error: null })) },
    });
    try {
      expect(await createPublisherStore(present.client).headStorageObject!('videos', 'u/a.mp4')).toEqual({ sizeBytes: MP4_BLOB.size });
    } finally {
      vi.unstubAllGlobals();
    }
    await expect(createPublisherStore(present.client).headStorageObject!('secrets', 'u/a.mp4')).rejects.toThrow(/unsupported bucket/);
  });
});
