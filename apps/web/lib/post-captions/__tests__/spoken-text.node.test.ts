import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadPostSpokenText, loadPostsSpokenText } from '../spoken-text';

const NOW = new Date('2026-12-20T10:00:00Z');
const SRT = '1\n00:00:00,000 --> 00:00:02,000\nOlá pessoal\n';

function client(data: unknown, error: { message: string } | null = null) {
  const eq = vi.fn(() => ({ maybeSingle: async () => ({ data, error }) }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { supabase: { from } as unknown as SupabaseClient, from, eq };
}

const OK_ROW = {
  status: 'ok',
  raw_text: SRT,
  text_purge_after: '2027-01-01T00:00:00Z',
  script_similarity: 0.25,
  script_mismatch: true,
};

describe('loadPostSpokenText', () => {
  it('returns the spoken words and the mismatch flag of a fresh caption', async () => {
    const { supabase, from, eq } = client(OK_ROW);
    await expect(loadPostSpokenText(supabase, 'post-1', NOW)).resolves.toEqual({
      text: 'Olá pessoal',
      scriptSimilarity: 0.25,
      scriptMismatch: true,
    });
    expect(from).toHaveBeenCalledWith('post_captions');
    expect(eq).toHaveBeenCalledWith('scheduled_post_id', 'post-1');
  });

  it('keeps the flag but no text once the text is purged or past its purge time', async () => {
    const purged = await loadPostSpokenText(client({ ...OK_ROW, raw_text: null }).supabase, 'post-1', NOW);
    expect(purged).toEqual({ text: null, scriptSimilarity: 0.25, scriptMismatch: true });
    const stale = await loadPostSpokenText(client(OK_ROW).supabase, 'post-1', new Date('2027-01-01T00:00:00Z'));
    expect(stale).toEqual({ text: null, scriptSimilarity: 0.25, scriptMismatch: true });
  });

  it('returns null when the post has no fetched caption', async () => {
    await expect(loadPostSpokenText(client(null).supabase, 'post-1', NOW)).resolves.toBeNull();
    const waiting = { ...OK_ROW, status: 'not_ready', raw_text: null, text_purge_after: null, script_similarity: null, script_mismatch: null };
    await expect(loadPostSpokenText(client(waiting).supabase, 'post-1', NOW)).resolves.toBeNull();
  });

  it('fails fast on a read error, a malformed row or a bad purge time', async () => {
    await expect(loadPostSpokenText(client(null, { message: 'down' }).supabase, 'post-1', NOW)).rejects.toThrow('post caption read failed: down');
    await expect(loadPostSpokenText(client({ status: 'ok' }).supabase, 'post-1', NOW)).rejects.toThrow('unexpected shape');
    await expect(loadPostSpokenText(client({ ...OK_ROW, text_purge_after: 'soon' }).supabase, 'post-1', NOW))
      .rejects.toThrow('text_purge_after is not a timestamp');
  });
});

describe('loadPostsSpokenText', () => {
  function batchClient(data: unknown, error: { message: string } | null = null) {
    const inFilter = vi.fn(async () => ({ data, error }));
    const select = vi.fn(() => ({ in: inFilter }));
    const from = vi.fn(() => ({ select }));
    return { supabase: { from } as unknown as SupabaseClient, from, select, inFilter };
  }

  it('reads every post in one query and keeps only the fetched captions', async () => {
    const waiting = { scheduled_post_id: 'post-2', status: 'not_ready', raw_text: null, text_purge_after: null, script_similarity: null, script_mismatch: null };
    const { supabase, select, inFilter } = batchClient([{ scheduled_post_id: 'post-1', ...OK_ROW }, waiting]);
    const spoken = await loadPostsSpokenText(supabase, ['post-1', 'post-2'], NOW);
    expect([...spoken]).toEqual([['post-1', { text: 'Olá pessoal', scriptSimilarity: 0.25, scriptMismatch: true }]]);
    expect(select).toHaveBeenCalledWith('scheduled_post_id, status, raw_text, text_purge_after, script_similarity, script_mismatch');
    expect(inFilter).toHaveBeenCalledWith('scheduled_post_id', ['post-1', 'post-2']);
  });

  it('reads nothing for no posts and fails fast on a read error or a malformed row', async () => {
    const empty = batchClient([]);
    await expect(loadPostsSpokenText(empty.supabase, [], NOW)).resolves.toEqual(new Map());
    expect(empty.from).not.toHaveBeenCalled();
    await expect(loadPostsSpokenText(batchClient(null, { message: 'down' }).supabase, ['post-1'], NOW)).rejects.toThrow('post caption read failed: down');
    await expect(loadPostsSpokenText(batchClient([{ ...OK_ROW }]).supabase, ['post-1'], NOW)).rejects.toThrow('unexpected shape');
  });
});
