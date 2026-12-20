import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { CaptionRowRejected, type CaptionRow, type CaptionRunDeps, type DueCaption, type FetchedCaption } from './caption-run';

const DueRowSchema = z
  .object({
    post_id: z.string().min(1),
    publish_outcomes: z.array(z.unknown()),
    attempts: z.number().int().nonnegative(),
    script_found: z.boolean(),
    script_hook: z.string().nullable(),
    script_body: z.string().nullable(),
  })
  .loose();

const CHECK_VIOLATION = '23514';

const PurgedSchema = z.number().int().nonnegative();

function dueCaption(row: z.infer<typeof DueRowSchema>): DueCaption {
  if (!row.script_found) return { postId: row.post_id, publishOutcomes: row.publish_outcomes, attempts: row.attempts, script: null };
  if (row.script_hook === null || row.script_body === null) {
    throw new Error(`find_user_captions_due returned a script without hook or body for post ${row.post_id}`);
  }
  return {
    postId: row.post_id,
    publishOutcomes: row.publish_outcomes,
    attempts: row.attempts,
    script: { hook: row.script_hook, body: row.script_body },
  };
}

function fetchedColumns(fetched: FetchedCaption | null): Record<string, string | number | boolean | null> {
  if (fetched === null) {
    return {
      track_id: null,
      language: null,
      fetched_at: null,
      raw_text: null,
      text_purge_after: null,
      char_count: null,
      script_similarity: null,
      script_mismatch: null,
    };
  }
  return {
    track_id: fetched.trackId,
    language: fetched.language,
    fetched_at: fetched.fetchedAt.toISOString(),
    raw_text: fetched.rawText,
    text_purge_after: fetched.textPurgeAfter.toISOString(),
    char_count: fetched.charCount,
    script_similarity: fetched.scriptSimilarity,
    script_mismatch: fetched.scriptMismatch,
  };
}

export async function purgeExpiredCaptionText(supabase: SupabaseClient, now: Date): Promise<number> {
  const { data, error } = await supabase.rpc('purge_expired_caption_text', {
    p_now: now.toISOString(),
    p_user_id: null,
  });
  if (error) throw new Error(`caption text purge failed: ${error.message}`);
  const parsed = PurgedSchema.safeParse(data);
  if (!parsed.success) throw new Error('purge_expired_caption_text returned no count');
  return parsed.data;
}

export function createPostCaptionStore(
  supabase: SupabaseClient,
  userId: string,
): Pick<CaptionRunDeps, 'listDue' | 'save'> {
  return {
    async listDue(now, limit) {
      const { data, error } = await supabase.rpc('find_user_captions_due', {
        p_user_id: userId,
        p_now: now.toISOString(),
        p_limit: limit,
      });
      if (error) throw new Error(`due captions lookup failed: ${error.message}`);
      const parsed = z.array(DueRowSchema).safeParse(data);
      if (!parsed.success) throw new Error(`find_user_captions_due returned an unexpected shape: ${z.prettifyError(parsed.error)}`);
      return parsed.data.map(dueCaption);
    },
    async save(row: CaptionRow) {
      const { error } = await supabase.from('post_captions').upsert(
        {
          scheduled_post_id: row.postId,
          user_id: userId,
          video_id: row.videoId,
          status: row.status,
          attempts: row.attempts,
          next_attempt_at: row.nextAttemptAt === null ? null : row.nextAttemptAt.toISOString(),
          updated_at: new Date().toISOString(),
          ...fetchedColumns(row.fetched),
        },
        { onConflict: 'scheduled_post_id' },
      );
      if (error?.code === CHECK_VIOLATION) throw new CaptionRowRejected(`caption row rejected: ${error.message}`);
      if (error) throw new Error(`caption write failed: ${error.message}`);
    },
  };
}
