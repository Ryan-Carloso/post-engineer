import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));

import { currentUserPromptVersion, readPostPromptFacts } from '@/lib/prompt-versions';
import { UserPromptStoreError } from '@/lib/user-prompts';

const VERSION = '7b0e6c1e-0000-4000-8000-000000000001';

interface Outcome {
  data: unknown;
  error: { code?: string; message: string } | null;
}

function tableDb(outcome: Outcome): { client: SupabaseClient; calls: Array<[string, ...unknown[]]> } {
  const calls: Array<[string, ...unknown[]]> = [];
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'order', 'limit']) {
    chain[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return chain;
    };
  }
  chain.maybeSingle = async () => outcome;
  const client = {
    from: (table: string) => {
      calls.push(['from', table]);
      return chain;
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

describe('currentUserPromptVersion', () => {
  it('reads the highest version of the prompt', async () => {
    const db = tableDb({ data: { id: VERSION, version: 4 }, error: null });
    expect(await currentUserPromptVersion(db.client, 'prompt-1')).toEqual({ versionId: VERSION, version: 4, kind: 'general' });
    expect(db.calls).toEqual([
      ['from', 'prompt_versions'],
      ['select', 'id, version, kind'],
      ['eq', 'prompt_id', 'prompt-1'],
      ['order', 'version', { ascending: false }],
      ['limit', 1],
    ]);
  });

  it('throws a store error on a read failure and when the prompt has no version', async () => {
    await expect(currentUserPromptVersion(tableDb({ data: null, error: { message: 'down' } }).client, 'p')).rejects.toBeInstanceOf(UserPromptStoreError);
    await expect(currentUserPromptVersion(tableDb({ data: null, error: null }).client, 'p')).rejects.toBeInstanceOf(UserPromptStoreError);
  });
});

describe('readPostPromptFacts', () => {
  it('resolves official and local promptRef values without a database lookup', async () => {
    const db = tableDb({ data: null, error: null });
    const hash = 'a'.repeat(64);
    expect(await readPostPromptFacts(db.client, `official:post-engineer-publish@sha256:${hash}`, 'user-1')).toEqual({
      slug: 'post-engineer-publish',
      title: 'post-engineer-publish',
      version: null,
      hash,
      source: 'official',
    });
    expect(await readPostPromptFacts(db.client, `local:my-skill@sha256:${hash}`, 'user-1')).toEqual({
      slug: 'my-skill',
      title: 'my-skill',
      version: null,
      hash,
      source: 'user',
    });
    expect(db.calls).toEqual([]);
  });

  it('reads legacy refs and raw UUIDs from prompt_versions', async () => {
    const db = tableDb({ data: { slug: 'calm', title: 'Calm', version: 3, source: 'user', owner_id: 'user-1', prompt_id: 'prompt-1' }, error: null });
    expect(await readPostPromptFacts(db.client, `legacy:${VERSION}`, 'user-1')).toEqual({ slug: 'calm', title: 'Calm', version: 3, hash: null, source: 'user' });
    expect(db.calls).toEqual([
      ['from', 'prompt_versions'],
      ['select', 'slug, title, version, source, owner_id, prompt_id'],
      ['eq', 'id', VERSION],
    ]);
  });

  it('returns null for malformed refs and looks up nothing', async () => {
    const db = tableDb({ data: null, error: null });
    expect(await readPostPromptFacts(db.client, 'local:my-skill@0123456789abcdef', 'user-1')).toBeNull();
    expect(await readPostPromptFacts(db.client, 'not-a-ref', 'user-1')).toBeNull();
    expect(db.calls).toEqual([]);
  });
});
