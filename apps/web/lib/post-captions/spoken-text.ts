import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { srtToText } from './caption-words';

const CaptionRowSchema = z.object({
  status: z.string().min(1),
  raw_text: z.string().nullable(),
  text_purge_after: z.string().nullable(),
  script_similarity: z.number().nullable(),
  script_mismatch: z.boolean().nullable(),
});

export interface PostSpokenText {
  text: string | null;
  scriptSimilarity: number | null;
  scriptMismatch: boolean | null;
}

function freshText(rawText: string | null, purgeAfter: string | null, now: Date): string | null {
  if (rawText === null || purgeAfter === null) return null;
  const purgeAt = Date.parse(purgeAfter);
  if (Number.isNaN(purgeAt)) throw new Error('post_captions.text_purge_after is not a timestamp');
  return purgeAt > now.getTime() ? srtToText(rawText) : null;
}

const CAPTION_COLUMNS = 'status, raw_text, text_purge_after, script_similarity, script_mismatch';

function spokenFromRow(data: unknown, now: Date): PostSpokenText | null {
  const parsed = CaptionRowSchema.safeParse(data);
  if (!parsed.success) throw new Error(`post_captions returned an unexpected shape: ${z.prettifyError(parsed.error)}`);
  const row = parsed.data;
  if (row.status !== 'ok') return null;
  return {
    text: freshText(row.raw_text, row.text_purge_after, now),
    scriptSimilarity: row.script_similarity,
    scriptMismatch: row.script_mismatch,
  };
}

export async function loadPostSpokenText(
  supabase: SupabaseClient,
  postId: string,
  now: Date,
): Promise<PostSpokenText | null> {
  const { data, error } = await supabase
    .from('post_captions')
    .select(CAPTION_COLUMNS)
    .eq('scheduled_post_id', postId)
    .maybeSingle();
  if (error) throw new Error(`post caption read failed: ${error.message}`);
  return data === null ? null : spokenFromRow(data, now);
}

export async function loadPostsSpokenText(
  supabase: SupabaseClient,
  postIds: readonly string[],
  now: Date,
): Promise<Map<string, PostSpokenText>> {
  const byPost = new Map<string, PostSpokenText>();
  if (postIds.length === 0) return byPost;
  const { data, error } = await supabase
    .from('post_captions')
    .select(`scheduled_post_id, ${CAPTION_COLUMNS}`)
    .in('scheduled_post_id', [...postIds]);
  if (error) throw new Error(`post caption read failed: ${error.message}`);
  const rows = z.array(z.object({ scheduled_post_id: z.string().min(1) }).loose()).safeParse(data);
  if (!rows.success) throw new Error(`post_captions returned an unexpected shape: ${z.prettifyError(rows.error)}`);
  for (const row of rows.data) {
    const spoken = spokenFromRow(row, now);
    if (spoken !== null) byPost.set(row.scheduled_post_id, spoken);
  }
  return byPost;
}
