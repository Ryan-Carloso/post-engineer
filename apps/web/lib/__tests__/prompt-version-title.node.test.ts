import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));

import { logger } from '@/lib/logger';
import { versionTitlesFor, type VersionTitleRow } from '@/lib/prompt-version-title';

interface Outcome {
  data: unknown;
  error: { code?: string; message: string } | null;
}

function promptsDb(outcome: Outcome): { client: SupabaseClient; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const chain = {
    select: (...args: unknown[]) => record('select', args),
    eq: (...args: unknown[]) => record('eq', args),
    in: (...args: unknown[]) => {
      record('in', args);
      return Promise.resolve(outcome);
    },
  };
  function record(method: string, args: unknown[]): typeof chain {
    calls.push([method, ...args]);
    return chain;
  }
  const client = {
    from: (table: string) => {
      calls.push(['from', table]);
      return chain;
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

function version(fields: Partial<VersionTitleRow>): VersionTitleRow {
  return { slug: 'calm', title: 'Saved title', source: 'user', owner_id: 'owner', prompt_id: 'prompt-1', ...fields };
}

describe('versionTitlesFor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the owner the title saved with the version and reads nothing else', async () => {
    const db = promptsDb({ data: [], error: null });
    const row = version({});
    expect((await versionTitlesFor(db.client, [row], 'owner')).get(row)).toBe('Saved title');
    expect(db.calls).toEqual([]);
  });

  it('shows an official version by its own title', async () => {
    const db = promptsDb({ data: [], error: null });
    const row = version({ source: 'official', owner_id: null, prompt_id: null });
    expect((await versionTitlesFor(db.client, [row], 'reader')).get(row)).toBe('Saved title');
    expect(db.calls).toEqual([]);
  });

  it('shows another user the current title of a public prompt only', async () => {
    const db = promptsDb({ data: [{ id: 'prompt-1', title: 'Current title' }], error: null });
    const shared = version({});
    const sameShared = version({ title: 'Older title' });
    const hidden = version({ slug: 'now-private', prompt_id: 'prompt-2' });
    const deleted = version({ slug: 'deleted', prompt_id: null });
    const titles = await versionTitlesFor(db.client, [shared, sameShared, hidden, deleted], 'reader');
    expect([shared, sameShared, hidden, deleted].map((row) => titles.get(row))).toEqual([
      'Current title',
      'Current title',
      'now-private',
      'deleted',
    ]);
    expect(db.calls).toEqual([
      ['from', 'user_prompts'],
      ['select', 'id, title'],
      ['eq', 'visibility', 'public'],
      ['in', 'id', ['prompt-1', 'prompt-2']],
    ]);
  });

  it('falls back to the slug, never to the saved title, and logs when the prompts cannot be read', async () => {
    const error = { code: 'XX000', message: 'down' };
    const db = promptsDb({ data: null, error });
    const row = version({});
    expect((await versionTitlesFor(db.client, [row], 'reader')).get(row)).toBe('calm');
    expect(logger.error).toHaveBeenCalledWith('[prompt-version-title] current titles lookup failed', error, { code: 'XX000', prompts: 1 });
  });
});
