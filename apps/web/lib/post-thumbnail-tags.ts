import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { isPersonaAllowed } from '@/lib/api-keys';
import { loadOutcomes } from '@/lib/publisher/types';
import {
  isThumbnailTaggable,
  PostThumbnailTagsSchema,
  type PostThumbnailTags,
  type ThumbnailTags,
  type ThumbnailTagSource,
} from '@/lib/contracts/thumbnail-tags';

const TagRowSchema = z.object({
  scheduled_post_id: z.string().min(1),
  tags: z.unknown(),
  source: z.unknown(),
  updated_at: z.unknown(),
});

const SavedRowSchema = z.object({ tags: z.unknown(), source: z.unknown(), updated_at: z.unknown() });

type TaggablePost = 'ok' | 'not_found' | 'not_youtube';

const TaggablePostRowSchema = z.object({ schedule_id: z.string().min(1), publish_outcomes: z.unknown() });
const TaggableScheduleRowSchema = z.object({ persona_id: z.string().nullable(), providers: z.array(z.string()).nullable() });

export type SaveThumbnailTagsOutcome =
  | { kind: 'saved'; thumbnailTags: PostThumbnailTags }
  | { kind: 'owner_set' }
  | { kind: 'not_found' };

const POST_NOT_FOUND_CODE = 'PT404';

export function thumbnailTagSourceFor(auth: { isApiKey?: boolean; isOAuth?: boolean }): ThumbnailTagSource {
  return auth.isApiKey === true || auth.isOAuth === true ? 'agent' : 'owner';
}

function parseStored(row: { tags: unknown; source: unknown; updated_at: unknown }): PostThumbnailTags {
  const parsed = PostThumbnailTagsSchema.safeParse({ tags: row.tags, source: row.source, updatedAt: row.updated_at });
  if (!parsed.success) throw new Error(`post_thumbnail_tags returned an unexpected shape: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

export async function loadTaggablePost(
  supabase: SupabaseClient,
  userId: string,
  postId: string,
  personaScope: readonly string[] | null,
): Promise<TaggablePost> {
  const post = await supabase
    .from('scheduled_posts')
    .select('schedule_id, publish_outcomes')
    .eq('id', postId)
    .eq('user_id', userId)
    .maybeSingle();
  if (post.error) throw new Error(`thumbnail tag post lookup failed: ${post.error.message}`);
  if (post.data === null) return 'not_found';
  const postRow = TaggablePostRowSchema.safeParse(post.data);
  if (!postRow.success) throw new Error(`thumbnail tag post returned an unexpected shape: ${z.prettifyError(postRow.error)}`);
  const schedule = await supabase
    .from('schedules')
    .select('persona_id, providers')
    .eq('id', postRow.data.schedule_id)
    .eq('user_id', userId)
    .maybeSingle();
  if (schedule.error) throw new Error(`thumbnail tag schedule lookup failed: ${schedule.error.message}`);
  if (schedule.data === null) return 'not_found';
  const scheduleRow = TaggableScheduleRowSchema.safeParse(schedule.data);
  if (!scheduleRow.success) throw new Error(`thumbnail tag schedule returned an unexpected shape: ${z.prettifyError(scheduleRow.error)}`);
  const { persona_id: personaId, providers } = scheduleRow.data;
  if (personaScope !== null && (personaId === null || !isPersonaAllowed(personaScope, personaId))) return 'not_found';
  const outcomeProviders = loadOutcomes(postRow.data.publish_outcomes).map((outcome) => outcome.provider);
  const targetProviders = providers === null ? [] : providers;
  return isThumbnailTaggable(targetProviders, outcomeProviders) ? 'ok' : 'not_youtube';
}

export async function savePostThumbnailTags(
  supabase: SupabaseClient,
  userId: string,
  postId: string,
  tags: ThumbnailTags,
  source: ThumbnailTagSource,
): Promise<SaveThumbnailTagsOutcome> {
  const { data, error } = await supabase.rpc('set_post_thumbnail_tags', {
    p_user_id: userId,
    p_post_id: postId,
    p_tags: tags,
    p_source: source,
  });
  if (error?.code === POST_NOT_FOUND_CODE) return { kind: 'not_found' };
  if (error) throw new Error(`thumbnail tag save failed: ${error.message}`);
  const rows = z.array(SavedRowSchema).safeParse(data);
  if (!rows.success) throw new Error(`set_post_thumbnail_tags returned an unexpected shape: ${z.prettifyError(rows.error)}`);
  const [saved] = rows.data;
  return saved === undefined ? { kind: 'owner_set' } : { kind: 'saved', thumbnailTags: parseStored(saved) };
}

export async function loadPostThumbnailTags(
  supabase: SupabaseClient,
  postIds: readonly string[],
): Promise<Map<string, PostThumbnailTags>> {
  const byPost = new Map<string, PostThumbnailTags>();
  if (postIds.length === 0) return byPost;
  const { data, error } = await supabase
    .from('post_thumbnail_tags')
    .select('scheduled_post_id, tags, source, updated_at')
    .in('scheduled_post_id', [...postIds]);
  if (error) throw new Error(`thumbnail tag read failed: ${error.message}`);
  const rows = z.array(TagRowSchema).safeParse(data);
  if (!rows.success) throw new Error(`post_thumbnail_tags returned an unexpected shape: ${z.prettifyError(rows.error)}`);
  for (const row of rows.data) byPost.set(row.scheduled_post_id, parseStored(row));
  return byPost;
}
