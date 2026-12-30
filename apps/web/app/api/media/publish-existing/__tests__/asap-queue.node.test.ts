import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/dispatch/dispatch', () => ({ syncSlotDispatch: vi.fn(async () => 'scheduled') }));
vi.mock('@/lib/native/seed-wiring', () => ({ seedNativeSlot: vi.fn(async () => 'seeded') }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/creation-totals', () => ({
  attachCreationTotal: vi.fn(async () => undefined),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), generateLogId: vi.fn(() => 'log-1') },
}));
vi.mock('@/lib/videos/signed-upload', () => {
  class VideoUploadError extends Error {
    constructor(
      message: string,
      public readonly status: number,
      public readonly code: string,
    ) {
      super(message);
      this.name = 'VideoUploadError';
    }
  }
  return {
    VideoUploadError,
    createSupabaseVideoUploadStore: vi.fn(),
  };
});

import { replayAsapQueue, scheduleAsapQueue } from '../asap-queue';
import { attachCreationTotal } from '@/lib/creation-totals';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { seedNativeSlot } from '@/lib/native/seed-wiring';
import { createSupabaseVideoUploadStore } from '@/lib/videos/signed-upload';
import type { PublishExistingContext } from '../context';

const USER_ID = 'user-uuid-1';
const UPLOAD_ID = '22222222-2222-4222-8222-222222222222';
const SCHEDULE_ID = '11111111-1111-4111-8111-111111111111';

interface QueueFakeConfig {
  scheduleLookupError?: { message: string };
  existingSchedule?: Record<string, unknown> | null;
  slotsLookupError?: { message: string };
  existingSlots?: Record<string, unknown>[];
  scheduleInsertError?: { code?: string; message?: string; details?: string } | null;
  slotInsertError?: { code?: string; message?: string; details?: string } | null;
  slotInsertRows?: Record<string, unknown>[];
  mastodonAccounts?: unknown[];
}

function fakeSupabase(config: QueueFakeConfig = {}) {
  const deletedSchedules: string[] = [];
  const removedPaths: string[] = [];
  const insertedSchedules: unknown[] = [];
  const insertedSlots: unknown[] = [];

  class Query {
    private table: string;
    private op: 'select' | 'insert' | 'delete' = 'select';

    constructor(table: string) {
      this.table = table;
    }

    select(): this {
      return this;
    }

    eq(): this {
      return this;
    }

    in(): this {
      return this;
    }

    order(): this {
      return this;
    }

    lt(): this {
      return this;
    }

    insert(values: unknown): this {
      this.op = 'insert';
      if (this.table === 'schedules') insertedSchedules.push(values);
      if (this.table === 'scheduled_posts') insertedSlots.push(...(values as unknown[]));
      return this;
    }

    delete(): this {
      this.op = 'delete';
      return this;
    }

    async maybeSingle(): Promise<{ data: unknown; error: unknown }> {
      if (this.table === 'schedules') {
        return { data: config.existingSchedule ?? null, error: config.scheduleLookupError ?? null };
      }
      return { data: null, error: null };
    }

    then<TResult1 = unknown, TResult2 = never>(
      onfulfilled?: ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ): Promise<TResult1 | TResult2> {
      let result: { data: unknown; error: unknown };
      if (this.table === 'schedules' && this.op === 'insert') {
        result = { data: null, error: config.scheduleInsertError ?? null };
      } else if (this.table === 'schedules' && this.op === 'delete') {
        deletedSchedules.push(SCHEDULE_ID);
        result = { data: null, error: null };
      } else if (this.table === 'scheduled_posts' && this.op === 'insert') {
        result = {
          data: config.slotInsertRows ?? [{ id: 'slot-1', slot_at: new Date().toISOString(), title: 'Queued video' }],
          error: config.slotInsertError ?? null,
        };
      } else if (this.table === 'scheduled_posts') {
        result = { data: config.existingSlots ?? [], error: config.slotsLookupError ?? null };
      } else if (this.table === 'social_accounts') {
        result = { data: config.mastodonAccounts ?? [], error: null };
      } else {
        result = { data: null, error: null };
      }
      return Promise.resolve(result).then(onfulfilled, onrejected);
    }
  }

  const client = {
    from: vi.fn((table: string) => new Query(table)),
    storage: {
      from: vi.fn(() => ({
        remove: vi.fn(async (paths: string[]) => {
          removedPaths.push(...paths);
          return { error: null };
        }),
      })),
    },
    __deletedSchedules: deletedSchedules,
    __removedPaths: removedPaths,
    __insertedSchedules: insertedSchedules,
    __insertedSlots: insertedSlots,
  };
  return client;
}

function uploadRow(): Record<string, unknown> {
  return {
    id: UPLOAD_ID,
    user_id: USER_ID,
    storage_path: `${USER_ID}/direct-uploads/${UPLOAD_ID}.mp4`,
    declared_content_type: 'video/mp4',
    detected_content_type: 'video/mp4',
    size_bytes: 3,
    status: 'ready',
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    created_at: '2026-11-14T11:00:00Z',
    consumed_at: null,
  };
}

function queueContext(client: unknown): PublishExistingContext {
  return {
    aiLabel: false,
    route: 'POST /api/media/publish-existing',
    supabase: client as never,
    userId: USER_ID,
    request: new Request('https://post-engineer.com/api/media/publish-existing', { method: 'POST' }),
    input: {
      media: { kind: 'upload', uploadId: UPLOAD_ID },
      title: 'Queued video',
      description: 'Publishes in the background.',
      personaId: '33333333-3333-4333-8333-333333333333',
      publishing: { mode: 'asap', providers: ['youtube'], pinterestBoardId: null },
      promptVersionId: undefined,
    } as unknown as PublishExistingContext['input'],
    accountIds: { youtube: ['ch-1'] } as unknown as PublishExistingContext['accountIds'],
    reconnectWarning: null,
    copyWarning: null,
    uploadRow: uploadRow() as never,
    uploadRows: [uploadRow()] as never,
    thumbnailRow: null,
    thumbnail: null,
    image: null,
    publishKey: 'schedule-test-key',
    logId: 'log-1',
    startTime: Date.now(),
  };
}

function mockStore(updateUpload: ReturnType<typeof vi.fn>) {
  vi.mocked(createSupabaseVideoUploadStore).mockReturnValue({ updateUpload } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('replayAsapQueue', () => {
  it('returns 500 when the idempotency lookup fails', async () => {
    const client = fakeSupabase({ scheduleLookupError: { message: 'db down' } });

    const response = await replayAsapQueue(client as never, SCHEDULE_ID, USER_ID, 'POST /api/media/publish-existing');

    expect(response?.status).toBe(500);
  });

  it('returns null when no schedule exists yet', async () => {
    const client = fakeSupabase({ existingSchedule: null });

    const response = await replayAsapQueue(client as never, SCHEDULE_ID, USER_ID, 'POST /api/media/publish-existing');

    expect(response).toBeNull();
  });

  it('returns 500 when the slots lookup fails', async () => {
    const client = fakeSupabase({
      existingSchedule: { id: SCHEDULE_ID, created_at: new Date().toISOString() },
      slotsLookupError: { message: 'db down' },
    });

    const response = await replayAsapQueue(client as never, SCHEDULE_ID, USER_ID, 'POST /api/media/publish-existing');

    expect(response?.status).toBe(500);
  });

  it('deletes a zombie schedule with no slots and returns null', async () => {
    const client = fakeSupabase({
      existingSchedule: { id: SCHEDULE_ID, created_at: new Date(Date.now() - 10 * 60 * 1000).toISOString() },
      existingSlots: [],
    });

    const response = await replayAsapQueue(client as never, SCHEDULE_ID, USER_ID, 'POST /api/media/publish-existing');

    expect(response).toBeNull();
    expect(client.__deletedSchedules).toContain(SCHEDULE_ID);
  });

  it('keeps a young schedule with no slots and returns null', async () => {
    const client = fakeSupabase({
      existingSchedule: { id: SCHEDULE_ID, created_at: new Date().toISOString() },
      existingSlots: [],
    });

    const response = await replayAsapQueue(client as never, SCHEDULE_ID, USER_ID, 'POST /api/media/publish-existing');

    expect(response).toBeNull();
    expect(client.__deletedSchedules).toHaveLength(0);
  });

  it('keeps the near-duplicate copy warning on an idempotent replay', async () => {
    const client = fakeSupabase({
      existingSchedule: { id: SCHEDULE_ID, created_at: new Date().toISOString() },
      existingSlots: [{ id: 'slot-1', slot_at: new Date().toISOString(), status: 'ready' }],
    });
    const copyWarning = {
      code: 'NEAR_DUPLICATE_COPY' as const,
      similarPost: { id: 'slot-old', title: 'Queued video', similarity: 0.9 },
    };

    const response = await replayAsapQueue(
      client as never,
      SCHEDULE_ID,
      USER_ID,
      'POST /api/media/publish-existing',
      copyWarning,
    );

    await expect(response?.json()).resolves.toMatchObject({ replayed: true, warnings: [copyWarning] });
  });
});

describe('scheduleAsapQueue', () => {
  it('returns 409 when the upload extension fails', async () => {
    const client = fakeSupabase();
    const updateUpload = vi.fn(async () => false);
    mockStore(updateUpload);

    const response = await scheduleAsapQueue(queueContext(client), SCHEDULE_ID);

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.code).toBe('VIDEO_UPLOAD_CONSUMED');
    expect(client.__insertedSchedules).toHaveLength(0);
  });

  it('returns 500 when the schedule insert fails', async () => {
    const client = fakeSupabase({ scheduleInsertError: { message: 'db down' } });
    const updateUpload = vi.fn(async () => true);
    mockStore(updateUpload);

    const response = await scheduleAsapQueue(queueContext(client), SCHEDULE_ID);

    expect(response.status).toBe(500);
  });

  it('returns 409 when the slot insert hits the upload reference index', async () => {
    const client = fakeSupabase({
      slotInsertError: {
        code: '23505',
        message: 'duplicate key value violates unique constraint "scheduled_posts_upload_media_ref_key"',
      },
    });
    const updateUpload = vi.fn(async () => true);
    mockStore(updateUpload);

    const response = await scheduleAsapQueue(queueContext(client), SCHEDULE_ID);

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.code).toBe('VIDEO_UPLOAD_SCHEDULED');
    expect(client.__deletedSchedules).toContain(SCHEDULE_ID);
  });

  it('returns 500 when the slot insert fails and deletes the schedule', async () => {
    const client = fakeSupabase({ slotInsertError: { message: 'db down' } });
    const updateUpload = vi.fn(async () => true);
    mockStore(updateUpload);

    const response = await scheduleAsapQueue(queueContext(client), SCHEDULE_ID);

    expect(response.status).toBe(500);
    expect(client.__deletedSchedules).toContain(SCHEDULE_ID);
  });

  it('queues a ready slot with the first comment', async () => {
    const client = fakeSupabase();
    const updateUpload = vi.fn(async () => true);
    mockStore(updateUpload);
    const ctx = queueContext(client);
    ctx.input = { ...ctx.input, firstComment: 'Link in bio' };

    const response = await scheduleAsapQueue(ctx, SCHEDULE_ID);

    expect(response.status).toBe(200);
    expect((client.__insertedSlots[0] as Record<string, unknown>).first_comment).toBe('Link in bio');
    expect((client.__insertedSlots[0] as Record<string, unknown>).status).toBe('ready');
    expect(seedNativeSlot).toHaveBeenCalledWith('slot-1');
    expect(syncSlotDispatch).toHaveBeenCalledWith('slot-1');
    expect(attachCreationTotal).toHaveBeenCalledWith(
      response,
      client,
      'scheduled_posts',
      'posts_total',
      USER_ID,
      1,
    );
  });
});

describe('scheduleAsapQueue Mastodon limits', () => {
  function mastodonContext(client: unknown): PublishExistingContext {
    const ctx = queueContext(client);
    ctx.input = {
      ...ctx.input,
      description: 'x'.repeat(600),
      publishing: { mode: 'asap', providers: ['mastodon'], pinterestBoardId: null },
    } as PublishExistingContext['input'];
    ctx.accountIds = { mastodon: ['mastodon.social:1'] } as unknown as PublishExistingContext['accountIds'];
    return ctx;
  }

  it('rejects copy over the default 500-character limit and creates nothing', async () => {
    const client = fakeSupabase({
      mastodonAccounts: [{ provider_account_id: 'mastodon.social:1', account_metadata: {} }],
    });
    const response = await scheduleAsapQueue(mastodonContext(client), SCHEDULE_ID);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: 'VALIDATION_FAILED',
      field: 'description',
    });
    expect(client.__insertedSchedules).toHaveLength(0);
    expect(client.__insertedSlots).toHaveLength(0);
  });

  it('fails closed when the Mastodon account row is missing', async () => {
    const client = fakeSupabase();
    const ctx = mastodonContext(client);
    ctx.input = { ...ctx.input, description: 'short' } as PublishExistingContext['input'];
    mockStore(vi.fn(async () => true));

    const response = await scheduleAsapQueue(ctx, SCHEDULE_ID);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: 'VALIDATION_FAILED',
      error: 'mastodon publish limits are unavailable for account mastodon.social:1',
    });
    expect(client.__insertedSchedules).toHaveLength(0);
    expect(client.__insertedSlots).toHaveLength(0);
  });

  it('uses the stored instance max_characters for the queued copy', async () => {
    const client = fakeSupabase({
      mastodonAccounts: [{ provider_account_id: 'mastodon.social:1', account_metadata: { max_characters: 800 } }],
    });
    mockStore(vi.fn(async () => true));

    const response = await scheduleAsapQueue(mastodonContext(client), SCHEDULE_ID);

    expect(response.status).toBe(200);
    expect(client.__insertedSlots).toHaveLength(1);
  });

  it('rejects uploaded media over the stored instance limit before creating anything', async () => {
    const client = fakeSupabase({
      mastodonAccounts: [
        {
          provider_account_id: 'mastodon.social:1',
          account_metadata: { video_size_limit: 1024, supported_mime_types: ['video/mp4'] },
        },
      ],
    });
    const ctx = mastodonContext(client);
    ctx.input = { ...ctx.input, description: 'short' } as PublishExistingContext['input'];
    ctx.uploadRow = { ...ctx.uploadRow!, size_bytes: 2048 } as PublishExistingContext['uploadRow'];
    mockStore(vi.fn(async () => true));

    const response = await scheduleAsapQueue(ctx, SCHEDULE_ID);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ field: 'media' });
    expect(client.__insertedSchedules).toHaveLength(0);
    expect(client.__insertedSlots).toHaveLength(0);
  });
});

describe('scheduleAsapQueue near-duplicate copy warning', () => {
  const copyWarning = {
    code: 'NEAR_DUPLICATE_COPY' as const,
    similarPost: { id: 'slot-old', title: 'Queued video', similarity: 0.9 },
  };

  it('queues the slot and returns the warning naming the similar post', async () => {
    const client = fakeSupabase();
    mockStore(vi.fn(async () => true));
    const ctx = queueContext(client);
    ctx.copyWarning = copyWarning;

    const response = await scheduleAsapQueue(ctx, SCHEDULE_ID);

    expect(response.status).toBe(200);
    expect(client.__insertedSlots).toHaveLength(1);
    await expect(response.json()).resolves.toMatchObject({ status: 'queued', warnings: [copyWarning] });
  });

  it('omits warnings when the copy is new', async () => {
    const client = fakeSupabase();
    mockStore(vi.fn(async () => true));

    const response = await scheduleAsapQueue(queueContext(client), SCHEDULE_ID);

    await expect(response.json()).resolves.not.toHaveProperty('warnings');
  });

  it('replays the queued slot when the schedule already exists', async () => {
    const client = fakeSupabase({
      scheduleInsertError: { code: '23505', message: 'duplicate key value violates unique constraint "schedules_pkey"' },
      existingSchedule: { id: SCHEDULE_ID, created_at: new Date().toISOString() },
      existingSlots: [{ id: 'slot-1', slot_at: '2026-12-01T20:00:00Z', title: 'Queued video', status: 'ready' }],
    });
    mockStore(vi.fn(async () => true));

    const response = await scheduleAsapQueue(queueContext(client), SCHEDULE_ID);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ replayed: true, status: 'queued', slot: { id: 'slot-1' } });
    expect(client.__insertedSlots).toHaveLength(0);
  });
});
