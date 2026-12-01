import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { listPipelinePosts, updatePipelinePost, type PipelineCaller } from '@/lib/pipeline-posts';

type Row = Record<string, unknown>;

class FakeQuery {
  private filters: ((row: Row) => boolean)[] = [];
  private limitCount: number | null = null;
  private updatePatch: Row | null = null;

  constructor(private rows: Row[]) {}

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

  update(patch: Row): this {
    this.updatePatch = patch;
    return this;
  }

  private matched(): Row[] {
    const out = this.rows.filter((row) => this.filters.every((filter) => filter(row)));
    return this.limitCount === null ? out : out.slice(0, this.limitCount);
  }

  async maybeSingle(): Promise<{ data: Row | null; error: null }> {
    const rows = this.matched();
    if (this.updatePatch !== null) {
      for (const row of rows) Object.assign(row, this.updatePatch);
    }
    return { data: rows[0] ?? null, error: null };
  }

  async single(): Promise<{ data: Row | null; error: null }> {
    return this.maybeSingle();
  }

  then(resolve: (value: { data: Row[]; error: null }) => void): void {
    resolve({ data: this.matched(), error: null });
  }
}

function makeSupabase(tables: Record<string, Row[]>): SupabaseClient {
  const sign = (bucket: string, path: string): string | null =>
    bucket === 'videos' && path === 'v/1.mp4' ? 'https://signed.invalid/v1.mp4' : null;
  return {
    from: (table: string) => new FakeQuery(tables[table] ?? []),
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

function tables(): Record<string, Row[]> {
  return {
    scheduled_posts: [
      {
        id: 'post-1',
        title: 'Video post',
        pipeline_status: 'video_awaiting_approval',
        pipeline_error: null,
        script: 'Hello.',
        rejected_reason: null,
        slot_at: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        status: 'pending',
        schedule_id: 'sched-1',
        user_id: 'user-1',
        created_by_api_key_id: 'key-1',
        updated_by_api_key_id: 'key-2',
        media_kind: 'upload',
        media_ref: 'upload-1',
        media_content_type: 'video/mp4',
      },
    ],
    schedules: [{ id: 'sched-1', persona_id: 'persona-1', providers: ['youtube'], user_id: 'user-1' }],
    personas: [{ id: 'persona-1', name: 'Persona', user_id: 'user-1' }],
    user_api_keys: [
      { id: 'key-1', name: 'Agente', user_id: 'user-1' },
      { id: 'key-2', name: 'Editor', user_id: 'user-1' },
    ],
    video_uploads: [{ id: 'upload-1', storage_path: 'v/1.mp4', user_id: 'user-1', status: 'ready' }],
  };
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
