import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CaptionRowRejected } from '../caption-run';
import { createPostCaptionStore, purgeExpiredCaptionText } from '../caption-store';

const USER = '00000000-0000-4000-8000-0000000000aa';
const NOW = new Date('2026-12-20T10:00:00Z');

function client(result: { data: unknown; error: { message: string; code?: string } | null }) {
  const upsert = vi.fn(async () => ({ error: result.error }));
  const rpc = vi.fn(async () => result);
  const from = vi.fn(() => ({ upsert }));
  const supabase = { rpc, from } as unknown as SupabaseClient;
  return { supabase, rpc, from, upsert };
}

const DUE_ROW = {
  post_id: 'post-1',
  published_at: '2026-12-15T00:00:00Z',
  publish_outcomes: [{ provider: 'youtube' }],
  attempts: 1,
  script_found: true,
  script_hook: 'Hook',
  script_body: 'Body',
};

describe('createPostCaptionStore', () => {
  it('lists the due captions of one user with their scripts', async () => {
    const { supabase, rpc } = client({ data: [DUE_ROW, { ...DUE_ROW, post_id: 'post-2', script_found: false, script_hook: null, script_body: null }], error: null });
    const rows = await createPostCaptionStore(supabase, USER).listDue(NOW, 5);
    expect(rpc).toHaveBeenCalledWith('find_user_captions_due', { p_user_id: USER, p_now: NOW.toISOString(), p_limit: 5 });
    expect(rows).toEqual([
      { postId: 'post-1', publishOutcomes: [{ provider: 'youtube' }], attempts: 1, script: { hook: 'Hook', body: 'Body' } },
      { postId: 'post-2', publishOutcomes: [{ provider: 'youtube' }], attempts: 1, script: null },
    ]);
  });

  it('fails fast on a malformed due row or a script without text', async () => {
    await expect(createPostCaptionStore(client({ data: [{ ...DUE_ROW, attempts: -1 }], error: null }).supabase, USER).listDue(NOW, 5))
      .rejects.toThrow('find_user_captions_due returned an unexpected shape');
    await expect(createPostCaptionStore(client({ data: [{ ...DUE_ROW, script_body: null }], error: null }).supabase, USER).listDue(NOW, 5))
      .rejects.toThrow('a script without hook or body for post post-1');
    await expect(createPostCaptionStore(client({ data: null, error: { message: 'down' } }).supabase, USER).listDue(NOW, 5))
      .rejects.toThrow('due captions lookup failed: down');
  });

  it('upserts a fetched caption with every column', async () => {
    const { supabase, from, upsert } = client({ data: null, error: null });
    await createPostCaptionStore(supabase, USER).save({
      postId: 'post-1',
      videoId: 'abcdefghijk',
      status: 'ok',
      attempts: 1,
      nextAttemptAt: null,
      fetched: {
        trackId: 't',
        language: 'pt',
        fetchedAt: NOW,
        rawText: 'abc',
        textPurgeAfter: new Date('2027-01-18T10:00:00Z'),
        charCount: 3,
        scriptSimilarity: 0.5,
        scriptMismatch: false,
      },
    });
    expect(from).toHaveBeenCalledWith('post_captions');
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      scheduled_post_id: 'post-1',
      user_id: USER,
      video_id: 'abcdefghijk',
      status: 'ok',
      attempts: 1,
      next_attempt_at: null,
      track_id: 't',
      language: 'pt',
      fetched_at: NOW.toISOString(),
      raw_text: 'abc',
      text_purge_after: '2027-01-18T10:00:00.000Z',
      char_count: 3,
      script_similarity: 0.5,
      script_mismatch: false,
    }), { onConflict: 'scheduled_post_id' });
  });

  it('clears the fetched columns of a retry and throws when the write fails', async () => {
    const ok = client({ data: null, error: null });
    await createPostCaptionStore(ok.supabase, USER).save({
      postId: 'post-1', videoId: 'abcdefghijk', status: 'not_ready', attempts: 2, nextAttemptAt: NOW, fetched: null,
    });
    expect(ok.upsert).toHaveBeenCalledWith(expect.objectContaining({
      status: 'not_ready', next_attempt_at: NOW.toISOString(), raw_text: null, track_id: null, char_count: null, script_mismatch: null,
    }), { onConflict: 'scheduled_post_id' });
    const failing = client({ data: null, error: { message: 'denied' } });
    await expect(createPostCaptionStore(failing.supabase, USER).save({
      postId: 'post-1', videoId: 'abcdefghijk', status: 'failed', attempts: 1, nextAttemptAt: NOW, fetched: null,
    })).rejects.toThrow('caption write failed: denied');
  });

  it('saves a terminal not-found row without a video id', async () => {
    const { supabase, upsert } = client({ data: null, error: null });
    await createPostCaptionStore(supabase, USER).save({
      postId: 'post-1', videoId: null, status: 'not_found', attempts: 1, nextAttemptAt: null, fetched: null,
    });
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      video_id: null, status: 'not_found', next_attempt_at: null,
    }), { onConflict: 'scheduled_post_id' });
  });

  it('throws a typed rejection when the row breaks a table check', async () => {
    const rejected = client({ data: null, error: { message: 'violates check constraint', code: '23514' } });
    const save = createPostCaptionStore(rejected.supabase, USER).save({
      postId: 'post-1', videoId: 'abcdefghijk', status: 'failed', attempts: 1, nextAttemptAt: NOW, fetched: null,
    });
    await expect(save).rejects.toBeInstanceOf(CaptionRowRejected);
    await expect(save).rejects.toThrow('caption row rejected: violates check constraint');
  });
});

describe('purgeExpiredCaptionText', () => {
  it('purges every user when no user is given', async () => {
    const { supabase, rpc } = client({ data: 0, error: null });
    await expect(purgeExpiredCaptionText(supabase, NOW)).resolves.toBe(0);
    expect(rpc).toHaveBeenCalledWith('purge_expired_caption_text', { p_now: NOW.toISOString(), p_user_id: null });
  });

  it('throws on an error or a missing count', async () => {
    await expect(purgeExpiredCaptionText(client({ data: null, error: { message: 'down' } }).supabase, NOW))
      .rejects.toThrow('caption text purge failed: down');
    await expect(purgeExpiredCaptionText(client({ data: null, error: null }).supabase, NOW))
      .rejects.toThrow('purge_expired_caption_text returned no count');
  });
});
