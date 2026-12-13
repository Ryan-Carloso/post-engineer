import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('@/lib/storage/r2-objects', () => ({
  deleteR2Object: vi.fn(),
  getR2Object: vi.fn(),
  headR2Object: vi.fn(async () => null),
  presignR2Put: vi.fn(),
  readR2ObjectStart: vi.fn(),
}));

const syncSlotDispatch = vi.hoisted(() => vi.fn(async (_slotId: string) => 'scheduled'));
vi.mock('@/lib/dispatch/dispatch', () => ({ syncSlotDispatch }));
const seedNativeSlot = vi.hoisted(() => vi.fn(async (_slotId: string) => 'seeded'));
vi.mock('@/lib/native/seed-wiring', () => ({ seedNativeSlot }));

import {
  createPipelinePost,
  listPipelinePosts,
  updatePipelinePost,
  type PipelineCaller,
} from '@/lib/pipeline-posts';

type Row = Record<string, unknown>;

interface Journal {
  inserts: Array<{ table: string; values: unknown }>;
  deletes: Array<{ table: string }>;
}

interface FakeOptions {
  errors?: Record<string, { message: string }>;
  failUpdate?: boolean;
  failDelete?: boolean;
  emptyUpdate?: boolean;
  journal?: Journal;
}

class FakeQuery {
  private filters: ((row: Row) => boolean)[] = [];
  private limitCount: number | null = null;
  private updatePatch: Row | null = null;
  private inserted: Row | null = null;
  private deleted = false;

  constructor(
    private rows: Row[],
    private table: string,
    private options: FakeOptions,
  ) {}

  select(): this {
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push((row) => row[column] === value);
    return this;
  }

  neq(column: string, value: unknown): this {
    this.filters.push((row) => row[column] !== value);
    return this;
  }

  not(column: string, operator: string, value: unknown): this {
    if (operator === 'is' && value === null) this.filters.push((row) => row[column] !== null);
    return this;
  }

  in(column: string, values: unknown[]): this {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }

  order(): this {
    return this;
  }

  limit(count: number): this {
    this.limitCount = count;
    return this;
  }

  insert(values: unknown): this {
    this.options.journal?.inserts.push({ table: this.table, values });
    const row = values as Row;
    this.inserted =
      this.table === 'schedules'
        ? { id: 'sched-new', ...row }
        : this.table === 'scheduled_posts'
          ? { id: 'post-new', ...row }
          : { ...row };
    return this;
  }

  update(patch: Row): this {
    this.updatePatch = patch;
    return this;
  }

  delete(): this {
    this.deleted = true;
    this.options.journal?.deletes.push({ table: this.table });
    return this;
  }

  private tableError(): { message: string } | null {
    return this.options.errors?.[this.table] ?? null;
  }

  private matched(): Row[] {
    const out = this.rows.filter((row) => this.filters.every((filter) => filter(row)));
    return this.limitCount === null ? out : out.slice(0, this.limitCount);
  }

  async maybeSingle(): Promise<{ data: Row | null; error: unknown }> {
    const error = this.tableError();
    if (error !== null) return { data: null, error };
    if (this.updatePatch !== null && this.options.failUpdate === true) {
      return { data: null, error: { message: 'update failed' } };
    }
    if (this.updatePatch !== null && this.options.emptyUpdate === true) {
      return { data: null, error: null };
    }
    const rows = this.matched();
    if (this.updatePatch !== null) {
      for (const row of rows) Object.assign(row, this.updatePatch);
    }
    return { data: rows[0] ?? null, error: null };
  }

  async single(): Promise<{ data: Row | null; error: unknown }> {
    const error = this.tableError();
    if (error !== null) return { data: null, error };
    if (this.inserted !== null) return { data: this.inserted, error: null };
    return this.maybeSingle();
  }

  then(resolve: (value: { data: Row[] | null; error: unknown }) => void): void {
    const error = this.tableError();
    if (error !== null) {
      resolve({ data: null, error });
      return;
    }
    if (this.deleted && this.options.failDelete === true) {
      resolve({ data: null, error: { message: 'delete failed' } });
      return;
    }
    resolve({ data: this.deleted ? [] : this.matched(), error: null });
  }
}

function makeSupabase(tables: Record<string, Row[]>, options: FakeOptions = {}): SupabaseClient {
  const sign = (bucket: string, path: string): string | null =>
    bucket === 'videos' && path === 'v/1.mp4'
      ? 'https://signed.invalid/v1.mp4'
      : bucket === 'videos' && path === 'v/t1.jpg'
        ? 'https://signed.invalid/t1.jpg'
        : null;
  return {
    from: (table: string) => new FakeQuery(tables[table] ?? [], table, options),
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string) => {
          const url = sign(bucket, path);
          return url === null ? { data: null, error: { message: 'missing' } } : { data: { signedUrl: url }, error: null };
        },
      }),
    },
  } as unknown as SupabaseClient;
}

const SESSION_CALLER: PipelineCaller = {
  userId: 'user-1',
  isApiKey: false,
  keyId: null,
  personaIds: null,
};
const KEY_CALLER: PipelineCaller = {
  userId: 'user-1',
  isApiKey: true,
  keyId: 'key-2',
  personaIds: ['persona-1'],
};
const YOLO_KEY_CALLER: PipelineCaller = {
  userId: 'user-1',
  isApiKey: true,
  keyId: 'key-2',
  personaIds: ['persona-1'],
};
const OTHER_PERSONA_CALLER: PipelineCaller = {
  userId: 'user-1',
  isApiKey: true,
  keyId: 'key-2',
  personaIds: ['persona-2'],
};

const THUMBNAIL_ID = '33333333-3333-4333-8333-333333333333';
const FUTURE = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
const PAST = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

function postRow(overrides: Row = {}): Row {
  return {
    id: 'post-1',
    title: 'Video post',
    description: 'Video description',
    youtube_tags: null,
    youtube_privacy: null,
    pipeline_status: 'video_awaiting_approval',
    pipeline_error: null,
    script: 'Hello.',
    rejected_reason: null,
    slot_at: FUTURE,
    status: 'pending',
    schedule_id: 'sched-1',
    user_id: 'user-1',
    created_by_api_key_id: 'key-1',
    updated_by_api_key_id: 'key-2',
    media_kind: 'upload',
    media_ref: 'upload-1',
    media_content_type: 'video/mp4',
    thumbnail_upload_id: null,
    ...overrides,
  };
}

const HOLD_GRAPH = {
  user_id: 'user-1',
  persona_id: 'persona-1',
  is_default: true,
  nodes: [
    { id: 'ideas', type: 'ideas' },
    { id: 'gate', type: 'human_approval' },
    { id: 'schedule', type: 'schedule' },
  ],
  edges: [
    { source: 'ideas', target: 'gate', kind: 'forward' },
    { source: 'gate', target: 'schedule', kind: 'forward' },
  ],
};

function holdTables(posts: Row[] = [postRow()]): Record<string, Row[]> {
  return { ...tables(posts), persona_pipelines: [HOLD_GRAPH] };
}

function tables(posts: Row[] = [postRow()]): Record<string, Row[]> {
  return {
    scheduled_posts: posts,
    schedules: [
      { id: 'sched-1', persona_id: 'persona-1', providers: ['youtube'], user_id: 'user-1', youtube_account_ids: ['UC1'], pinterest_board_id: null },
      { id: 'sched-2', persona_id: 'persona-2', providers: ['instagram'], user_id: 'user-1', instagram_account_ids: ['ig-1'], pinterest_board_id: null },
    ],
    personas: [
      { id: 'persona-1', name: 'Persona', user_id: 'user-1' },
      { id: 'persona-2', name: 'Segunda', user_id: 'user-1' },
    ],
    persona_default_accounts: [{ persona_id: 'persona-1', provider: 'youtube', provider_account_id: 'UC1' }],
    user_api_keys: [
      { id: 'key-1', name: 'Agente', user_id: 'user-1' },
      { id: 'key-2', name: 'Editor', user_id: 'user-1' },
    ],
    video_uploads: [
      { id: 'upload-1', storage_path: 'v/1.mp4', user_id: 'user-1', status: 'ready' },
      { id: 'upload-2', storage_path: 'v/2.mp4', user_id: 'user-1', status: 'processing' },
      { id: THUMBNAIL_ID, storage_path: 'v/t1.jpg', user_id: 'user-1', status: 'ready', declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg', size_bytes: 1000 },
    ],
  };
}

function journal(): Journal {
  return { inserts: [], deletes: [] };
}

describe('listPipelinePosts media and mover', () => {
  it('signs the video preview and names the key that moved the post', async () => {
    const result = await listPipelinePosts(makeSupabase(tables()), SESSION_CALLER, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.posts).toHaveLength(1);
    expect(result.value.posts[0]?.mediaUrl).toBe('https://signed.invalid/v1.mp4');
    expect(result.value.posts[0]?.createdByKeyName).toBe('Agente');
    expect(result.value.posts[0]?.lastMovedByKeyName).toBe('Editor');
  });

  it('lists many posts in order with each preview resolved', async () => {
    const store = tables([
      postRow({ id: 'post-1', media_ref: 'upload-1' }),
      postRow({ id: 'post-2', media_ref: 'upload-2' }),
      postRow({ id: 'post-3', media_ref: 'upload-1' }),
    ]);
    const result = await listPipelinePosts(makeSupabase(store), SESSION_CALLER, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.posts.map((post) => post.id)).toEqual(['post-1', 'post-2', 'post-3']);
    expect(result.value.posts.map((post) => post.mediaUrl)).toEqual([
      'https://signed.invalid/v1.mp4',
      null,
      'https://signed.invalid/v1.mp4',
    ]);
  });
});

describe('pipeline post thumbnail', () => {
  function awaitingVideo(): Row {
    return postRow({ pipeline_status: 'video_generating', media_kind: null, media_ref: null, media_content_type: null });
  }

  it('stores the ready thumbnail upload with the video and returns its signed preview', async () => {
    const store = tables([awaitingVideo()]);
    const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
      status: 'video_awaiting_approval',
      uploadId: 'upload-1',
      thumbnailUploadId: `  ${THUMBNAIL_ID} `,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(store.scheduled_posts[0]?.thumbnail_upload_id).toBe(THUMBNAIL_ID);
    expect(result.value.thumbnailUploadId).toBe(THUMBNAIL_ID);
    expect(result.value.thumbnailUrl).toBe('https://signed.invalid/t1.jpg');
  });

  it('stores no thumbnail when the move sends none', async () => {
    const store = tables([awaitingVideo()]);
    const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
      status: 'video_awaiting_approval',
      uploadId: 'upload-1',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(store.scheduled_posts[0]?.thumbnail_upload_id).toBeNull();
    expect(result.value.thumbnailUploadId).toBeNull();
    expect(result.value.thumbnailUrl).toBeNull();
  });

  it.each([
    ['not an id', 'cover.png', 400, 'thumbnailUploadId must be an upload id.'],
    ['a non-string', 42, 400, 'thumbnailUploadId must be an upload id.'],
    ['unknown', '99999999-9999-4999-8999-999999999999', 404, 'Thumbnail upload not found.'],
  ])('answers %s with %i before touching the post', async (_label, thumbnailUploadId, status, error) => {
    const store = tables([awaitingVideo()]);
    const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
      status: 'video_awaiting_approval',
      uploadId: 'upload-1',
      thumbnailUploadId,
    });
    expect(result).toEqual({ ok: false, failure: { status, error } });
    expect(store.scheduled_posts[0]?.pipeline_status).toBe('video_generating');
  });

  it('answers 404 for a thumbnail upload that is not ready', async () => {
    const store = tables([awaitingVideo()]);
    store.video_uploads.push({ id: '55555555-5555-4555-8555-555555555555', storage_path: 'v/t5.jpg', user_id: 'user-1', status: 'pending', declared_content_type: 'image/jpeg', size_bytes: 10 });
    const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
      status: 'video_awaiting_approval',
      uploadId: 'upload-1',
      thumbnailUploadId: '55555555-5555-4555-8555-555555555555',
    });
    expect(result).toEqual({ ok: false, failure: { status: 404, error: 'Thumbnail upload not found.' } });
  });

  it('answers 404 for another user thumbnail upload', async () => {
    const store = tables([awaitingVideo()]);
    store.video_uploads.push({ id: '66666666-6666-4666-8666-666666666666', storage_path: 'v/t6.jpg', user_id: 'user-2', status: 'ready', declared_content_type: 'image/jpeg', size_bytes: 10 });
    const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
      status: 'video_awaiting_approval',
      uploadId: 'upload-1',
      thumbnailUploadId: '66666666-6666-4666-8666-666666666666',
    });
    expect(result).toEqual({ ok: false, failure: { status: 404, error: 'Thumbnail upload not found.' } });
  });

  it('answers 400 for a thumbnail upload that is a video or over 2 MB', async () => {
    for (const id of ['video', 'big']) {
      const store = tables([awaitingVideo()]);
      store.video_uploads.push(
        id === 'video'
          ? { id: '77777777-7777-4777-8777-777777777777', storage_path: 'v/t7.mp4', user_id: 'user-1', status: 'ready', declared_content_type: 'video/mp4', detected_content_type: 'video/mp4', size_bytes: 10 }
          : { id: '88888888-8888-4888-8888-888888888888', storage_path: 'v/t8.jpg', user_id: 'user-1', status: 'ready', declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg', size_bytes: 3 * 1024 * 1024 },
      );
      const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
        status: 'video_awaiting_approval',
        uploadId: 'upload-1',
        thumbnailUploadId: id === 'video' ? '77777777-7777-4777-8777-777777777777' : '88888888-8888-4888-8888-888888888888',
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.failure.status).toBe(400);
        expect(result.failure.error).toContain('JPEG or PNG image of at most 2 MB');
      }
    }
  });

  it('answers 409 when the thumbnail upload is already attached to another post', async () => {
    const store = tables([awaitingVideo(), postRow({ id: 'post-2', thumbnail_upload_id: THUMBNAIL_ID, status: 'pending' })]);
    const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
      status: 'video_awaiting_approval',
      uploadId: 'upload-1',
      thumbnailUploadId: THUMBNAIL_ID,
    });
    expect(result).toEqual({ ok: false, failure: { status: 409, error: 'That thumbnail upload is already attached to another post.' } });
    expect(store.scheduled_posts[0]?.pipeline_status).toBe('video_generating');
  });

  it('lets a failed post release its thumbnail upload for a new post', async () => {
    const store = tables([awaitingVideo(), postRow({ id: 'post-2', thumbnail_upload_id: THUMBNAIL_ID, status: 'failed' })]);
    const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
      status: 'video_awaiting_approval',
      uploadId: 'upload-1',
      thumbnailUploadId: THUMBNAIL_ID,
    });
    expect(result.ok).toBe(true);
  });

  it('answers 500 when the thumbnail upload lookup fails', async () => {
    const result = await updatePipelinePost(
      makeSupabase(tables([awaitingVideo()]), { errors: { video_uploads: { message: 'db down' } } }),
      YOLO_KEY_CALLER,
      'post-1',
      { status: 'video_awaiting_approval', uploadId: 'upload-1', thumbnailUploadId: THUMBNAIL_ID },
    );
    expect(result).toEqual({ ok: false, failure: { status: 500, error: 'Failed to update the pipeline post.' } });
  });

  it('lists the thumbnail preview of a post that has one and none for a post without', async () => {
    const withThumbnail = postRow({ id: 'post-1', thumbnail_upload_id: THUMBNAIL_ID });
    const without = postRow({ id: 'post-2' });
    const result = await listPipelinePosts(makeSupabase(tables([withThumbnail, without])), SESSION_CALLER, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = new Map(result.value.posts.map((post) => [post.id, post]));
    expect(byId.get('post-1')?.thumbnailUrl).toBe('https://signed.invalid/t1.jpg');
    expect(byId.get('post-1')?.thumbnailUploadId).toBe(THUMBNAIL_ID);
    expect(byId.get('post-2')?.thumbnailUrl).toBeNull();
  });

  it('lists no thumbnail preview once the post is no longer pending or ready', async () => {
    const published = postRow({ thumbnail_upload_id: THUMBNAIL_ID, status: 'published' });
    const result = await listPipelinePosts(makeSupabase(tables([published])), SESSION_CALLER, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.posts[0]?.thumbnailUploadId).toBe(THUMBNAIL_ID);
    expect(result.value.posts[0]?.thumbnailUrl).toBeNull();
  });
});

describe('updatePipelinePost mover', () => {
  it('records the moving key and returns its name with the preview', async () => {
    const store = holdTables();
    const result = await updatePipelinePost(makeSupabase(store), KEY_CALLER, 'post-1', {
      status: 'scheduled',
      publishAt: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.pipelineStatus).toBe('scheduled');
    expect(result.value.lastMovedByKeyName).toBe('Editor');
    expect(result.value.mediaUrl).toBe('https://signed.invalid/v1.mp4');
    expect(store.scheduled_posts[0]?.updated_by_api_key_id).toBe('key-2');
    expect(store.scheduled_posts[0]?.status).toBe('awaiting_approval');
  });
});

describe('createPipelinePost', () => {
  it('creates the schedule and the post in prompt with the persona default accounts', async () => {
    const log = journal();
    syncSlotDispatch.mockClear();
    const result = await createPipelinePost(makeSupabase(tables(), { journal: log }), SESSION_CALLER, {
      personaId: 'persona-1',
      title: '  Morning routine  ',
      description: '  Morning copy  ',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.pipelineStatus).toBe('prompt');
    expect(result.value.title).toBe('Morning routine');
    expect(result.value.description).toBe('Morning copy');
    expect(result.value.personaId).toBe('persona-1');
    expect(syncSlotDispatch).toHaveBeenCalledWith(result.value.id);
    expect(result.value.personaName).toBe('Persona');
    expect(result.value.providers).toEqual(['youtube']);
    expect(result.value.mediaUrl).toBeNull();
    const scheduleInsert = log.inserts.find((entry) => entry.table === 'schedules');
    expect(scheduleInsert?.values).toMatchObject({
      user_id: 'user-1',
      persona_id: 'persona-1',
      publish_mode: 'scheduled',
      youtube_account_ids: ['UC1'],
      providers: ['youtube'],
    });
    const postInsert = log.inserts.find((entry) => entry.table === 'scheduled_posts');
    expect(postInsert?.values).toMatchObject({
      schedule_id: 'sched-new',
      user_id: 'user-1',
      status: 'pending',
      title: 'Morning routine',
      description: 'Morning copy',
      pipeline_status: 'prompt',
      created_by_api_key_id: null,
    });
  });

  it.each([
    ['a blank title', '   ', 'title is required.'],
    ['a missing title', undefined, 'title is required.'],
    ['a title over 200 characters', 'x'.repeat(201), 'title is too long.'],
    ['a non-string title', 42, 'title must be text.'],
  ])('answers 400 on %s', async (_label, title, error) => {
    const result = await createPipelinePost(makeSupabase(tables()), SESSION_CALLER, {
      personaId: 'persona-1',
      title: title as string,
      description: 'Morning copy',
    });
    expect(result).toEqual({ ok: false, failure: { status: 400, error } });
  });

  it.each([
    ['a blank description', '   ', 'description is required.'],
    ['a missing description', undefined, 'description is required.'],
    ['a description over 5000 characters', 'x'.repeat(5001), 'description is too long.'],
    ['a non-string description', 42, 'description must be text.'],
  ])('answers 400 on %s and creates nothing', async (_label, description, error) => {
    const log = journal();
    const result = await createPipelinePost(makeSupabase(tables(), { journal: log }), SESSION_CALLER, {
      personaId: 'persona-1',
      title: 'Morning routine',
      description: description as string,
    });
    expect(result).toEqual({ ok: false, failure: { status: 400, error } });
    expect(log.inserts).toEqual([]);
  });

  it('answers 400 when the persona has no bound account to publish to', async () => {
    const store = tables();
    store.persona_default_accounts = [];
    const log = journal();
    const result = await createPipelinePost(makeSupabase(store, { journal: log }), SESSION_CALLER, {
      personaId: 'persona-1',
      title: 'Morning routine',
      description: 'Morning copy',
    });
    expect(result).toEqual({
      ok: false,
      failure: { status: 400, error: 'at least one publish provider is required' },
    });
    expect(log.inserts).toEqual([]);
  });

  it('answers 400 when the persona publishes to pinterest without a board', async () => {
    const store = tables();
    store.persona_default_accounts = [{ persona_id: 'persona-1', provider: 'pinterest', provider_account_id: 'pin-1' }];
    const result = await createPipelinePost(makeSupabase(store), SESSION_CALLER, {
      personaId: 'persona-1',
      title: 'Morning routine',
      description: 'Morning copy',
    });
    expect(result).toEqual({
      ok: false,
      failure: { status: 400, error: 'pinterest publish requires a board id' },
    });
  });

  it('stores the pinterest board when the persona publishes to pinterest', async () => {
    const store = tables();
    store.persona_default_accounts = [{ persona_id: 'persona-1', provider: 'pinterest', provider_account_id: 'pin-1' }];
    const log = journal();
    const result = await createPipelinePost(makeSupabase(store, { journal: log }), SESSION_CALLER, {
      personaId: 'persona-1',
      title: 'Morning routine',
      description: 'Morning copy',
      pinterestBoardId: 'board-1',
    });
    expect(result.ok).toBe(true);
    const scheduleInsert = log.inserts.find((entry) => entry.table === 'schedules');
    expect(scheduleInsert?.values).toMatchObject({ pinterest_board_id: 'board-1', providers: ['pinterest'] });
  });

  it('answers 403 when the key is scoped to another persona', async () => {
    const result = await createPipelinePost(makeSupabase(tables()), OTHER_PERSONA_CALLER, {
      personaId: 'persona-1',
      title: 'Morning routine',
      description: 'Morning copy',
    });
    expect(result).toEqual({
      ok: false,
      failure: {
        status: 403,
        error: 'This API key cannot access persona persona-1.',
        code: 'persona_scope_denied',
        personaId: 'persona-1',
      },
    });
  });

  it('answers 404 when the persona is not owned by the caller', async () => {
    const result = await createPipelinePost(makeSupabase(tables()), SESSION_CALLER, {
      personaId: 'persona-9',
      title: 'Morning routine',
      description: 'Morning copy',
    });
    expect(result).toEqual({ ok: false, failure: { status: 404, error: 'Persona not found.' } });
  });

  it('answers 500 when the persona lookup fails', async () => {
    const result = await createPipelinePost(
      makeSupabase(tables(), { errors: { personas: { message: 'db down' } } }),
      SESSION_CALLER,
      { personaId: 'persona-1', title: 'Morning routine', description: 'Morning copy' },
    );
    expect(result).toEqual({ ok: false, failure: { status: 500, error: 'Failed to create the pipeline post.' } });
  });

  it('answers 500 when the default accounts lookup throws', async () => {
    const result = await createPipelinePost(
      makeSupabase(tables(), { errors: { persona_default_accounts: { message: 'db down' } } }),
      SESSION_CALLER,
      { personaId: 'persona-1', title: 'Morning routine', description: 'Morning copy' },
    );
    expect(result).toEqual({ ok: false, failure: { status: 500, error: 'Failed to create the pipeline post.' } });
  });

  it('answers 500 without a post insert when the schedule insert fails', async () => {
    const log = journal();
    const result = await createPipelinePost(
      makeSupabase(tables(), { errors: { schedules: { message: 'db down' } }, journal: log }),
      SESSION_CALLER,
      { personaId: 'persona-1', title: 'Morning routine', description: 'Morning copy' },
    );
    expect(result).toEqual({ ok: false, failure: { status: 500, error: 'Failed to create the pipeline post.' } });
    expect(log.inserts.some((entry) => entry.table === 'scheduled_posts')).toBe(false);
  });

  it('deletes the schedule again when the post insert fails', async () => {
    const log = journal();
    syncSlotDispatch.mockClear();
    const result = await createPipelinePost(
      makeSupabase(tables(), { errors: { scheduled_posts: { message: 'db down' } }, journal: log }),
      SESSION_CALLER,
      { personaId: 'persona-1', title: 'Morning routine', description: 'Morning copy' },
    );
    expect(result).toEqual({ ok: false, failure: { status: 500, error: 'Failed to create the pipeline post.' } });
    expect(log.deletes).toEqual([{ table: 'schedules' }]);
    expect(syncSlotDispatch).not.toHaveBeenCalled();
  });
});

describe('updatePipelinePost transitions', () => {
  it('attaches the trimmed script when moving prompt to script_awaiting_approval', async () => {
    const store = tables([postRow({ pipeline_status: 'prompt', script: null })]);
    syncSlotDispatch.mockClear();
    const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
      status: 'script_awaiting_approval',
      script: '  Scene 1.  ',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.pipelineStatus).toBe('script_awaiting_approval');
    expect(store.scheduled_posts[0]?.script).toBe('Scene 1.');
    expect(syncSlotDispatch).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', undefined, 'script is required.'],
    ['blank', '   ', 'script is required.'],
    ['over 20000 characters', 'x'.repeat(20001), 'script is too long.'],
    ['non-string', 42, 'script must be text.'],
  ])('answers 400 on a %s script', async (_label, script, error) => {
    const result = await updatePipelinePost(
      makeSupabase(tables([postRow({ pipeline_status: 'prompt', script: null })])),
      YOLO_KEY_CALLER,
      'post-1',
      { status: 'script_awaiting_approval', script },
    );
    expect(result).toEqual({ ok: false, failure: { status: 400, error } });
  });

  it('records the failure message when moving prompt to prompt_failed', async () => {
    const store = tables([postRow({ pipeline_status: 'prompt', pipeline_error: null })]);
    const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
      status: 'prompt_failed',
      error: 'model timed out',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.pipelineStatus).toBe('prompt_failed');
    expect(store.scheduled_posts[0]?.pipeline_error).toBe('model timed out');
  });

  it('answers 400 when prompt_failed has no error', async () => {
    const result = await updatePipelinePost(
      makeSupabase(tables([postRow({ pipeline_status: 'prompt' })])),
      YOLO_KEY_CALLER,
      'post-1',
      { status: 'prompt_failed' },
    );
    expect(result).toEqual({ ok: false, failure: { status: 400, error: 'error is required.' } });
  });

  it('clears the error and the rejection reason when retrying to prompt', async () => {
    const store = tables([
      postRow({ pipeline_status: 'prompt_failed', pipeline_error: 'boom', rejected_reason: 'nope' }),
    ]);
    const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
      status: 'prompt',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(store.scheduled_posts[0]?.pipeline_error).toBeNull();
    expect(store.scheduled_posts[0]?.rejected_reason).toBeNull();
  });

  it('records the trimmed reason when the owner rejects', async () => {
    const store = tables([postRow({ pipeline_status: 'script_awaiting_approval' })]);
    const result = await updatePipelinePost(makeSupabase(store), SESSION_CALLER, 'post-1', {
      status: 'rejected',
      reason: '  off-brand  ',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.pipelineStatus).toBe('rejected');
    expect(store.scheduled_posts[0]?.rejected_reason).toBe('off-brand');
  });

  it('rejects without a reason when none is given', async () => {
    const store = tables([postRow({ pipeline_status: 'script_awaiting_approval' })]);
    const result = await updatePipelinePost(makeSupabase(store), SESSION_CALLER, 'post-1', {
      status: 'rejected',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(store.scheduled_posts[0]?.rejected_reason).toBeNull();
  });

  it('answers 403 when an API key tries to reject', async () => {
    const result = await updatePipelinePost(
      makeSupabase(tables([postRow({ pipeline_status: 'script_awaiting_approval' })])),
      YOLO_KEY_CALLER,
      'post-1',
      { status: 'rejected', reason: 'nope' },
    );
    expect(result).toEqual({
      ok: false,
      failure: { status: 403, error: 'Only the account owner can reject a pipeline post.' },
    });
  });

  it('answers 400 on an over-long rejection reason', async () => {
    const result = await updatePipelinePost(
      makeSupabase(tables([postRow({ pipeline_status: 'script_awaiting_approval' })])),
      SESSION_CALLER,
      'post-1',
      { status: 'rejected', reason: 'x'.repeat(1001) },
    );
    expect(result).toEqual({ ok: false, failure: { status: 400, error: 'reason is too long.' } });
  });

  it('attaches the ready upload when moving to video_awaiting_approval', async () => {
    const store = tables([postRow({ pipeline_status: 'video_generating', media_kind: null, media_ref: null, media_content_type: null })]);
    const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
      status: 'video_awaiting_approval',
      uploadId: 'upload-1',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(store.scheduled_posts[0]?.media_kind).toBe('upload');
    expect(store.scheduled_posts[0]?.media_ref).toBe('upload-1');
  });

  it.each([
    ['missing', undefined, 'uploadId is required.'],
    ['blank', '   ', 'uploadId is required.'],
    ['non-string', 42, 'uploadId is required.'],
  ])('answers 400 on a %s upload id', async (_label, uploadId, error) => {
    const result = await updatePipelinePost(
      makeSupabase(tables([postRow({ pipeline_status: 'video_generating' })])),
      YOLO_KEY_CALLER,
      'post-1',
      { status: 'video_awaiting_approval', uploadId },
    );
    expect(result).toEqual({ ok: false, failure: { status: 400, error } });
  });

  it('answers 404 when the upload is unknown or not ready', async () => {
    for (const uploadId of ['upload-9', 'upload-2']) {
      const result = await updatePipelinePost(
        makeSupabase(tables([postRow({ pipeline_status: 'video_generating' })])),
        YOLO_KEY_CALLER,
        'post-1',
        { status: 'video_awaiting_approval', uploadId },
      );
      expect(result).toEqual({ ok: false, failure: { status: 404, error: 'Upload not found.' } });
    }
  });

  it('answers 409 on an illegal transition and on a same-status move', async () => {
    const illegal = await updatePipelinePost(
      makeSupabase(tables([postRow({ pipeline_status: 'prompt' })])),
      YOLO_KEY_CALLER,
      'post-1',
      { status: 'scheduled' },
    );
    expect(illegal).toEqual({
      ok: false,
      failure: { status: 409, error: 'That status change is not allowed.' },
    });
    const same = await updatePipelinePost(makeSupabase(tables()), YOLO_KEY_CALLER, 'post-1', {
      status: 'video_awaiting_approval',
    });
    expect(same).toEqual({
      ok: false,
      failure: { status: 409, error: 'That status change is not allowed.' },
    });
  });

  it('answers 403 when the key is scoped to another persona', async () => {
    const result = await updatePipelinePost(
      makeSupabase(tables([postRow({ pipeline_status: 'prompt', script: null })])),
      OTHER_PERSONA_CALLER,
      'post-1',
      { status: 'script_awaiting_approval', script: 'Hello.' },
    );
    expect(result).toEqual({
      ok: false,
      failure: {
        status: 403,
        error: 'This API key cannot access persona persona-1.',
        code: 'persona_scope_denied',
        personaId: 'persona-1',
      },
    });
  });

  it.each([
    ['a legacy post with no description', { description: null }, 'slot has no video description'],
    ['a post with no media', { media_kind: null, media_ref: null }, 'media is required'],
    ['a youtube title deriving zero tags', { title: '!!!' }, 'youtube publish requires at least one tag'],
  ])('answers 409 and keeps %s in video_awaiting_approval when scheduling', async (_label, overrides, error) => {
    const store = tables([postRow(overrides)]);
    const result = await updatePipelinePost(makeSupabase(store), KEY_CALLER, 'post-1', { status: 'scheduled' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.status).toBe(409);
      expect(result.failure.error).toContain(error);
    }
    expect(store.scheduled_posts[0]?.pipeline_status).toBe('video_awaiting_approval');
    expect(store.scheduled_posts[0]?.status).toBe('pending');
  });

  it('answers 409 when scheduling a post whose schedule has no provider account', async () => {
    const store = tables();
    store.schedules[0] = { ...store.schedules[0], youtube_account_ids: [] };
    const result = await updatePipelinePost(makeSupabase(store), KEY_CALLER, 'post-1', { status: 'scheduled' });
    expect(result).toEqual({
      ok: false,
      failure: { status: 409, error: 'youtube publish requires at least one account id' },
    });
    expect(store.scheduled_posts[0]?.status).toBe('pending');
  });

  it('holds publish-now while the graph carries a gate before schedule', async () => {
    const store = holdTables();
    const result = await updatePipelinePost(makeSupabase(store), KEY_CALLER, 'post-1', {
      status: 'scheduled',
      publishNow: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.status).toBe('awaiting_approval');
    expect(store.scheduled_posts[0]?.status).toBe('awaiting_approval');
  });

  it('publishes now when the graph has no gate', async () => {
    const store = tables();
    syncSlotDispatch.mockClear();
    const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
      status: 'scheduled',
      publishNow: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.status).toBe('ready');
    expect(store.scheduled_posts[0]?.status).toBe('ready');
    expect(syncSlotDispatch).toHaveBeenCalledWith('post-1');
  });

  it('seeds the native upload step of a queued pipeline post before its alarm', async () => {
    const store = tables();
    seedNativeSlot.mockClear();
    syncSlotDispatch.mockClear();
    const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
      status: 'scheduled',
      publishNow: true,
    });
    expect(result.ok).toBe(true);
    expect(seedNativeSlot).toHaveBeenCalledWith('post-1');
    expect(seedNativeSlot.mock.invocationCallOrder[0]).toBeLessThan(
      syncSlotDispatch.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('seeds nothing while the post waits at the gate', async () => {
    const store = holdTables();
    seedNativeSlot.mockClear();
    const result = await updatePipelinePost(makeSupabase(store), KEY_CALLER, 'post-1', {
      status: 'scheduled',
      publishNow: true,
    });
    expect(result.ok).toBe(true);
    expect(seedNativeSlot).not.toHaveBeenCalled();
    expect(syncSlotDispatch).toHaveBeenCalledWith('post-1');
  });

  it('keeps a future slot time when scheduling without a publish time', async () => {
    const store = holdTables();
    const result = await updatePipelinePost(makeSupabase(store), KEY_CALLER, 'post-1', {
      status: 'scheduled',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.status).toBe('awaiting_approval');
    expect(result.value.slotAt).toBe(FUTURE);
    expect(store.scheduled_posts[0]?.slot_at).toBe(FUTURE);
  });

  it.each([
    ['a past slot and no publish time', PAST, undefined, 'publishAt is required.'],
    ['a past publish time', FUTURE, PAST, 'publishAt must be in the future.'],
    ['a malformed publish time', FUTURE, 'not-a-date', 'publishAt must be a timestamp.'],
  ])('answers 400 on %s', async (_label, slotAt, publishAt, error) => {
    const result = await updatePipelinePost(
      makeSupabase(tables([postRow({ slot_at: slotAt })])),
      KEY_CALLER,
      'post-1',
      { status: 'scheduled', publishAt },
    );
    expect(result).toEqual({ ok: false, failure: { status: 400, error } });
  });

  it('answers 409 when the post has no persona', async () => {
    const store = tables();
    store.schedules[0] = { ...store.schedules[0], persona_id: null };
    const result = await updatePipelinePost(makeSupabase(store), YOLO_KEY_CALLER, 'post-1', {
      status: 'scheduled',
    });
    expect(result).toEqual({
      ok: false,
      failure: { status: 409, error: 'The pipeline post has no persona.' },
    });
  });

  it('answers 404 when the post does not exist or has no pipeline status', async () => {
    const missing = await updatePipelinePost(makeSupabase(tables()), SESSION_CALLER, 'post-9', {
      status: 'scheduled',
    });
    expect(missing).toEqual({ ok: false, failure: { status: 404, error: 'Pipeline post not found.' } });
    const bogus = await updatePipelinePost(
      makeSupabase(tables([postRow({ pipeline_status: 'bogus' })])),
      SESSION_CALLER,
      'post-1',
      { status: 'scheduled' },
    );
    expect(bogus).toEqual({ ok: false, failure: { status: 404, error: 'Pipeline post not found.' } });
  });

  it('answers 500 when the post lookup fails and when the schedule is gone', async () => {
    const lookup = await updatePipelinePost(
      makeSupabase(tables(), { errors: { scheduled_posts: { message: 'db down' } } }),
      SESSION_CALLER,
      'post-1',
      { status: 'scheduled' },
    );
    expect(lookup).toEqual({ ok: false, failure: { status: 500, error: 'Failed to load the pipeline post.' } });
    const gone = await updatePipelinePost(
      makeSupabase(tables([postRow({ schedule_id: 'sched-9' })])),
      SESSION_CALLER,
      'post-1',
      { status: 'scheduled' },
    );
    expect(gone).toEqual({ ok: false, failure: { status: 500, error: 'Failed to load the pipeline post.' } });
  });

  it('answers 500 when the guarded update itself fails', async () => {
    const result = await updatePipelinePost(makeSupabase(tables(), { failUpdate: true }), KEY_CALLER, 'post-1', {
      status: 'scheduled',
    });
    expect(result).toEqual({ ok: false, failure: { status: 500, error: 'Failed to update the pipeline post.' } });
  });
});

describe('listPipelinePosts filters', () => {
  function twoPosts(): Record<string, Row[]> {
    return tables([
      postRow({ id: 'post-1', schedule_id: 'sched-1' }),
      postRow({
        id: 'post-2',
        title: 'Second post',
        schedule_id: 'sched-2',
        media_kind: null,
        media_ref: null,
        media_content_type: null,
      }),
    ]);
  }

  it('filters by persona and by provider', async () => {
    const byPersona = await listPipelinePosts(makeSupabase(twoPosts()), SESSION_CALLER, { personaId: 'persona-2' });
    expect(byPersona.ok).toBe(true);
    if (!byPersona.ok) return;
    expect(byPersona.value.posts.map((post) => post.id)).toEqual(['post-2']);
    expect(byPersona.value.posts[0]?.personaName).toBe('Segunda');
    const byProvider = await listPipelinePosts(makeSupabase(twoPosts()), SESSION_CALLER, { provider: 'instagram' });
    expect(byProvider.ok).toBe(true);
    if (!byProvider.ok) return;
    expect(byProvider.value.posts.map((post) => post.id)).toEqual(['post-2']);
  });

  it('answers 400 on an unknown provider filter', async () => {
    const result = await listPipelinePosts(makeSupabase(twoPosts()), SESSION_CALLER, { provider: 'nope' });
    expect(result).toEqual({ ok: false, failure: { status: 400, error: 'provider is unknown.' } });
  });

  it('hides ungranted personas from a scoped key but not from a session', async () => {
    const scoped = await listPipelinePosts(makeSupabase(twoPosts()), KEY_CALLER, {});
    expect(scoped.ok).toBe(true);
    if (!scoped.ok) return;
    expect(scoped.value.posts.map((post) => post.id)).toEqual(['post-1']);
    const session = await listPipelinePosts(makeSupabase(twoPosts()), SESSION_CALLER, {});
    expect(session.ok).toBe(true);
    if (!session.ok) return;
    expect(session.value.posts.map((post) => post.id)).toEqual(['post-1', 'post-2']);
  });

  it('skips rows whose pipeline status is not a pipeline status', async () => {
    const store = tables([postRow(), postRow({ id: 'post-2', pipeline_status: 'bogus', schedule_id: 'sched-2' })]);
    const result = await listPipelinePosts(makeSupabase(store), SESSION_CALLER, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.posts.map((post) => post.id)).toEqual(['post-1']);
  });

  it('flags truncation at the list limit', async () => {
    const rows = Array.from({ length: 201 }, (_, index) =>
      postRow({ id: `post-${index}`, schedule_id: 'sched-1', media_kind: null, media_ref: null, media_content_type: null }),
    );
    const result = await listPipelinePosts(makeSupabase(tables(rows)), SESSION_CALLER, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.posts).toHaveLength(200);
    expect(result.value.truncated).toBe(true);
  });

  it('answers 500 when the list query fails and when the schedules lookup fails', async () => {
    const listFailed = await listPipelinePosts(
      makeSupabase(twoPosts(), { errors: { scheduled_posts: { message: 'db down' } } }),
      SESSION_CALLER,
      {},
    );
    expect(listFailed).toEqual({ ok: false, failure: { status: 500, error: 'Failed to list pipeline posts.' } });
    const schedulesFailed = await listPipelinePosts(
      makeSupabase(twoPosts(), { errors: { schedules: { message: 'db down' } } }),
      SESSION_CALLER,
      {},
    );
    expect(schedulesFailed).toEqual({ ok: false, failure: { status: 500, error: 'Failed to list pipeline posts.' } });
  });
});

describe('pipeline error branches', () => {
  it('answers 500 when the schedule lookup fails during an update', async () => {
    const result = await updatePipelinePost(
      makeSupabase(tables(), { errors: { schedules: { message: 'db down' } } }),
      KEY_CALLER,
      'post-1',
      { status: 'scheduled' },
    );
    expect(result).toEqual({ ok: false, failure: { status: 500, error: 'Failed to load the pipeline post.' } });
  });

  it('still answers 500 when the schedule cleanup after a failed post insert fails', async () => {
    const journal: Journal = { inserts: [], deletes: [] };
    const result = await createPipelinePost(
      makeSupabase(tables(), { errors: { scheduled_posts: { message: 'db down' } }, failDelete: true, journal }),
      YOLO_KEY_CALLER,
      { title: 'Cleanup post', description: 'Cleanup copy', personaId: 'persona-1' },
    );
    expect(result).toEqual({ ok: false, failure: { status: 500, error: 'Failed to create the pipeline post.' } });
    expect(journal.deletes).toEqual([{ table: 'schedules' }]);
  });

  it('answers 409 when the guarded update matches no row', async () => {
    const result = await updatePipelinePost(makeSupabase(tables(), { emptyUpdate: true }), KEY_CALLER, 'post-1', {
      status: 'scheduled',
    });
    expect(result).toEqual({
      ok: false,
      failure: { status: 409, error: 'That status change is not allowed.' },
    });
  });

  it('answers 500 when the upload lookup fails', async () => {
    const result = await updatePipelinePost(
      makeSupabase(tables([postRow({ pipeline_status: 'video_generating' })]), { errors: { video_uploads: { message: 'db down' } } }),
      YOLO_KEY_CALLER,
      'post-1',
      { status: 'video_awaiting_approval', uploadId: 'upload-1' },
    );
    expect(result).toEqual({ ok: false, failure: { status: 500, error: 'Failed to update the pipeline post.' } });
  });

  it('returns an empty list without loading names for zero rows', async () => {
    const result = await listPipelinePosts(makeSupabase(tables([])), SESSION_CALLER, {});
    expect(result).toEqual({ ok: true, value: { posts: [], truncated: false } });
  });

  it('lists posts without persona names when the names lookup fails', async () => {
    const result = await listPipelinePosts(
      makeSupabase(tables(), { errors: { personas: { message: 'db down' } } }),
      SESSION_CALLER,
      {},
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.posts).toHaveLength(1);
    expect(result.value.posts[0]?.personaName).toBeNull();
  });

  it('lists posts without key names when the key names lookup fails', async () => {
    const result = await listPipelinePosts(
      makeSupabase(tables(), { errors: { user_api_keys: { message: 'db down' } } }),
      SESSION_CALLER,
      {},
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.posts).toHaveLength(1);
    expect(result.value.posts[0]?.createdByKeyName).toBeNull();
    expect(result.value.posts[0]?.lastMovedByKeyName).toBeNull();
  });

  it('records no mover name when an API key without an id moves a post', async () => {
    const caller: PipelineCaller = {
      userId: 'user-1',
      isApiKey: true,
      keyId: null,
      personaIds: ['persona-1'],
    };
    const result = await updatePipelinePost(makeSupabase(tables()), caller, 'post-1', { status: 'scheduled' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.lastMovedByKeyName).toBeNull();
  });
});

describe('pipeline persona scope edges', () => {
  const EMPTY_SCOPE_CALLER: PipelineCaller = { ...KEY_CALLER, personaIds: [] };
  const UNRESTRICTED_CALLER: PipelineCaller = { ...KEY_CALLER, personaIds: null };
  const UNRESTRICTED_YOLO_CALLER: PipelineCaller = { ...KEY_CALLER, personaIds: null};

  it('answers 403 when a key with an empty persona list creates a post', async () => {
    const result = await createPipelinePost(makeSupabase(tables()), EMPTY_SCOPE_CALLER, {
      personaId: 'persona-1',
      title: 'Morning routine',
      description: 'Morning copy',
    });
    expect(result).toEqual({
      ok: false,
      failure: {
        status: 403,
        error: 'This API key cannot access persona persona-1.',
        code: 'persona_scope_denied',
        personaId: 'persona-1',
      },
    });
  });

  it('lets an unrestricted key create a post for any persona and records the key', async () => {
    const log = journal();
    const result = await createPipelinePost(makeSupabase(tables(), { journal: log }), UNRESTRICTED_CALLER, {
      personaId: 'persona-1',
      title: 'Morning routine',
      description: 'Morning copy',
    });
    expect(result.ok).toBe(true);
    const scheduleInsert = log.inserts.find((entry) => entry.table === 'schedules');
    expect(scheduleInsert?.values).toMatchObject({ persona_id: 'persona-1' });
    const postInsert = log.inserts.find((entry) => entry.table === 'scheduled_posts');
    expect(postInsert?.values).toMatchObject({ created_by_api_key_id: 'key-2' });
  });

  it('answers 403 when a key with an empty persona list moves a post', async () => {
    const result = await updatePipelinePost(
      makeSupabase(tables([postRow({ pipeline_status: 'prompt', script: null })])),
      EMPTY_SCOPE_CALLER,
      'post-1',
      { status: 'script_awaiting_approval', script: 'Hello.' },
    );
    expect(result).toEqual({
      ok: false,
      failure: {
        status: 403,
        error: 'This API key cannot access persona persona-1.',
        code: 'persona_scope_denied',
        personaId: 'persona-1',
      },
    });
  });

  it('lists every persona for an unrestricted key', async () => {
    const store = tables([
      postRow({ id: 'post-1', schedule_id: 'sched-1' }),
      postRow({ id: 'post-2', schedule_id: 'sched-2', media_kind: null, media_ref: null, media_content_type: null }),
    ]);
    const result = await listPipelinePosts(makeSupabase(store), UNRESTRICTED_CALLER, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.posts.map((post) => post.id)).toEqual(['post-1', 'post-2']);
  });

  it('holds publish-now for a key whose persona graph carries a gate', async () => {
    const store = holdTables();
    const result = await updatePipelinePost(makeSupabase(store), UNRESTRICTED_CALLER, 'post-1', {
      status: 'scheduled',
      publishNow: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.status).toBe('awaiting_approval');
  });

  it('schedules straight to ready for an unrestricted yolo key', async () => {
    const store = tables();
    const result = await updatePipelinePost(makeSupabase(store), UNRESTRICTED_YOLO_CALLER, 'post-1', {
      status: 'scheduled',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.status).toBe('ready');
    expect(store.scheduled_posts[0]?.status).toBe('ready');
  });
});
