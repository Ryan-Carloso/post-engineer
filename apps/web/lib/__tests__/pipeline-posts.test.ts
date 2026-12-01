import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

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
    bucket === 'videos' && path === 'v/1.mp4' ? 'https://signed.invalid/v1.mp4' : null;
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

const SESSION_CALLER: PipelineCaller = { userId: 'user-1', isApiKey: false, keyId: null, grants: 'all', legacyScopes: null };
const KEY_CALLER: PipelineCaller = {
  userId: 'user-1',
  isApiKey: true,
  keyId: 'key-2',
  grants: [{ personaId: 'persona-1', scopes: ['approve', 'schedule'] }],
  legacyScopes: null,
};
const ALL_SCOPES_CALLER: PipelineCaller = {
  userId: 'user-1',
  isApiKey: true,
  keyId: 'key-2',
  grants: [{ personaId: 'persona-1', scopes: ['scripts:create', 'videos:upload', 'approve', 'schedule', 'publish'] }],
  legacyScopes: null,
};
const NO_SCOPE_CALLER: PipelineCaller = {
  userId: 'user-1',
  isApiKey: true,
  keyId: 'key-2',
  grants: [{ personaId: 'persona-1', scopes: [] }],
  legacyScopes: null,
};

const FUTURE = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
const PAST = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

function postRow(overrides: Row = {}): Row {
  return {
    id: 'post-1',
    title: 'Video post',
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
    ...overrides,
  };
}

function tables(posts: Row[] = [postRow()]): Record<string, Row[]> {
  return {
    scheduled_posts: posts,
    schedules: [
      { id: 'sched-1', persona_id: 'persona-1', providers: ['youtube'], user_id: 'user-1' },
      { id: 'sched-2', persona_id: 'persona-2', providers: ['instagram'], user_id: 'user-1' },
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
});

describe('updatePipelinePost mover', () => {
  it('records the moving key and returns its name with the preview', async () => {
    const store = tables();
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
  });
});

describe('createPipelinePost', () => {
  it('creates the schedule and the post in prompt with the persona default accounts', async () => {
    const log = journal();
    const result = await createPipelinePost(makeSupabase(tables(), { journal: log }), SESSION_CALLER, {
      personaId: 'persona-1',
      title: '  Morning routine  ',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.pipelineStatus).toBe('prompt');
    expect(result.value.title).toBe('Morning routine');
    expect(result.value.personaId).toBe('persona-1');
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
    });
    expect(result).toEqual({ ok: false, failure: { status: 400, error } });
  });

  it('answers 403 naming persona and scope when the key lacks scripts:create', async () => {
    const result = await createPipelinePost(makeSupabase(tables()), NO_SCOPE_CALLER, {
      personaId: 'persona-1',
      title: 'Morning routine',
    });
    expect(result).toEqual({
      ok: false,
      failure: {
        status: 403,
        error: 'Missing scope scripts:create for persona persona-1.',
        code: 'missing_scope',
        personaId: 'persona-1',
        scope: 'scripts:create',
      },
    });
  });

  it('answers 404 when the persona is not owned by the caller', async () => {
    const result = await createPipelinePost(makeSupabase(tables()), SESSION_CALLER, {
      personaId: 'persona-9',
      title: 'Morning routine',
    });
    expect(result).toEqual({ ok: false, failure: { status: 404, error: 'Persona not found.' } });
  });

  it('answers 500 when the persona lookup fails', async () => {
    const result = await createPipelinePost(
      makeSupabase(tables(), { errors: { personas: { message: 'db down' } } }),
      SESSION_CALLER,
      { personaId: 'persona-1', title: 'Morning routine' },
    );
    expect(result).toEqual({ ok: false, failure: { status: 500, error: 'Failed to create the pipeline post.' } });
  });

  it('answers 500 when the default accounts lookup throws', async () => {
    const result = await createPipelinePost(
      makeSupabase(tables(), { errors: { persona_default_accounts: { message: 'db down' } } }),
      SESSION_CALLER,
      { personaId: 'persona-1', title: 'Morning routine' },
    );
    expect(result).toEqual({ ok: false, failure: { status: 500, error: 'Failed to create the pipeline post.' } });
  });

  it('answers 500 without a post insert when the schedule insert fails', async () => {
    const log = journal();
    const result = await createPipelinePost(
      makeSupabase(tables(), { errors: { schedules: { message: 'db down' } }, journal: log }),
      SESSION_CALLER,
      { personaId: 'persona-1', title: 'Morning routine' },
    );
    expect(result).toEqual({ ok: false, failure: { status: 500, error: 'Failed to create the pipeline post.' } });
    expect(log.inserts.some((entry) => entry.table === 'scheduled_posts')).toBe(false);
  });

  it('deletes the schedule again when the post insert fails', async () => {
    const log = journal();
    const result = await createPipelinePost(
      makeSupabase(tables(), { errors: { scheduled_posts: { message: 'db down' } }, journal: log }),
      SESSION_CALLER,
      { personaId: 'persona-1', title: 'Morning routine' },
    );
    expect(result).toEqual({ ok: false, failure: { status: 500, error: 'Failed to create the pipeline post.' } });
    expect(log.deletes).toEqual([{ table: 'schedules' }]);
  });
});

describe('updatePipelinePost transitions', () => {
  it('attaches the trimmed script when moving prompt to script_awaiting_approval', async () => {
    const store = tables([postRow({ pipeline_status: 'prompt', script: null })]);
    const result = await updatePipelinePost(makeSupabase(store), ALL_SCOPES_CALLER, 'post-1', {
      status: 'script_awaiting_approval',
      script: '  Scene 1.  ',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.pipelineStatus).toBe('script_awaiting_approval');
    expect(store.scheduled_posts[0]?.script).toBe('Scene 1.');
  });

  it.each([
    ['missing', undefined, 'script is required.'],
    ['blank', '   ', 'script is required.'],
    ['over 20000 characters', 'x'.repeat(20001), 'script is too long.'],
    ['non-string', 42, 'script must be text.'],
  ])('answers 400 on a %s script', async (_label, script, error) => {
    const result = await updatePipelinePost(
      makeSupabase(tables([postRow({ pipeline_status: 'prompt', script: null })])),
      ALL_SCOPES_CALLER,
      'post-1',
      { status: 'script_awaiting_approval', script },
    );
    expect(result).toEqual({ ok: false, failure: { status: 400, error } });
  });

  it('records the failure message when moving prompt to prompt_failed', async () => {
    const store = tables([postRow({ pipeline_status: 'prompt', pipeline_error: null })]);
    const result = await updatePipelinePost(makeSupabase(store), ALL_SCOPES_CALLER, 'post-1', {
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
      ALL_SCOPES_CALLER,
      'post-1',
      { status: 'prompt_failed' },
    );
    expect(result).toEqual({ ok: false, failure: { status: 400, error: 'error is required.' } });
  });

  it('clears the error and the rejection reason when retrying to prompt', async () => {
    const store = tables([
      postRow({ pipeline_status: 'prompt_failed', pipeline_error: 'boom', rejected_reason: 'nope' }),
    ]);
    const result = await updatePipelinePost(makeSupabase(store), ALL_SCOPES_CALLER, 'post-1', {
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
      ALL_SCOPES_CALLER,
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
    const result = await updatePipelinePost(makeSupabase(store), ALL_SCOPES_CALLER, 'post-1', {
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
      ALL_SCOPES_CALLER,
      'post-1',
      { status: 'video_awaiting_approval', uploadId },
    );
    expect(result).toEqual({ ok: false, failure: { status: 400, error } });
  });

  it('answers 404 when the upload is unknown or not ready', async () => {
    for (const uploadId of ['upload-9', 'upload-2']) {
      const result = await updatePipelinePost(
        makeSupabase(tables([postRow({ pipeline_status: 'video_generating' })])),
        ALL_SCOPES_CALLER,
        'post-1',
        { status: 'video_awaiting_approval', uploadId },
      );
      expect(result).toEqual({ ok: false, failure: { status: 404, error: 'Upload not found.' } });
    }
  });

  it('answers 409 on an illegal transition and on a same-status move', async () => {
    const illegal = await updatePipelinePost(
      makeSupabase(tables([postRow({ pipeline_status: 'prompt' })])),
      ALL_SCOPES_CALLER,
      'post-1',
      { status: 'scheduled' },
    );
    expect(illegal).toEqual({
      ok: false,
      failure: { status: 409, error: 'That status change is not allowed.' },
    });
    const same = await updatePipelinePost(makeSupabase(tables()), ALL_SCOPES_CALLER, 'post-1', {
      status: 'video_awaiting_approval',
    });
    expect(same).toEqual({
      ok: false,
      failure: { status: 409, error: 'That status change is not allowed.' },
    });
  });

  it('answers 403 naming the missing scope for the transition', async () => {
    const result = await updatePipelinePost(
      makeSupabase(tables([postRow({ pipeline_status: 'prompt', script: null })])),
      NO_SCOPE_CALLER,
      'post-1',
      { status: 'script_awaiting_approval', script: 'Hello.' },
    );
    expect(result).toEqual({
      ok: false,
      failure: {
        status: 403,
        error: 'Missing scope scripts:create for persona persona-1.',
        code: 'missing_scope',
        personaId: 'persona-1',
        scope: 'scripts:create',
      },
    });
  });

  it('answers 403 when publish-now lacks the publish scope', async () => {
    const result = await updatePipelinePost(makeSupabase(tables()), KEY_CALLER, 'post-1', {
      status: 'scheduled',
      publishNow: true,
    });
    expect(result).toEqual({
      ok: false,
      failure: {
        status: 403,
        error: 'Missing scope publish for persona persona-1.',
        code: 'missing_scope',
        personaId: 'persona-1',
        scope: 'publish',
      },
    });
  });

  it('keeps a future slot time when scheduling without a publish time', async () => {
    const store = tables();
    const result = await updatePipelinePost(makeSupabase(store), KEY_CALLER, 'post-1', {
      status: 'scheduled',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.status).toBe('ready');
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
    const result = await updatePipelinePost(makeSupabase(store), ALL_SCOPES_CALLER, 'post-1', {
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

describe('legacy key callers with grants all', () => {
  const legacyCaller = (legacyScopes: PipelineCaller['legacyScopes']): PipelineCaller => ({
    userId: 'user-1',
    isApiKey: true,
    keyId: 'key-1',
    grants: 'all',
    legacyScopes,
  });

  it('allows a legacy key with no stored scopes to create', async () => {
    const result = await createPipelinePost(makeSupabase(tables()), legacyCaller(null), {
      title: 'Legacy post',
      personaId: 'persona-1',
    });
    expect(result.ok).toBe(true);
  });

  it('denies publish-now when the legacy scopes lack approve and publish', async () => {
    const result = await updatePipelinePost(makeSupabase(tables()), legacyCaller(['scripts:create']), 'post-1', {
      status: 'scheduled',
      publishNow: true,
    });
    expect(result).toEqual({
      ok: false,
      failure: {
        status: 403,
        error: 'Missing scope approve for persona persona-1.',
        code: 'missing_scope',
        personaId: 'persona-1',
        scope: 'approve',
      },
    });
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
      ALL_SCOPES_CALLER,
      { title: 'Cleanup post', personaId: 'persona-1' },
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
      ALL_SCOPES_CALLER,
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
      grants: [{ personaId: 'persona-1', scopes: ['scripts:create', 'videos:upload', 'approve', 'schedule', 'publish'] }],
      legacyScopes: null,
    };
    const result = await updatePipelinePost(makeSupabase(tables()), caller, 'post-1', { status: 'scheduled' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.lastMovedByKeyName).toBeNull();
  });
});
