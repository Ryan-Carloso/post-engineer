import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { liveTargets, type LiveTarget } from '@/lib/metrics/live-counts';
import { loadLivePosts } from '@/lib/metrics/live-counts-store';
import { metricsTargets } from '@/lib/metrics/post-metrics';
import { isSocialProvider } from '@/lib/providers/registry';
import { resolvePublishLinks } from '@/lib/publish-links';
import { isPlaceholderProviderAccountId } from '@/lib/social-accounts';
import type { CommentNotice } from '@/lib/api-comment-notices';
import { COMMENT_CHECK_MAX_POSTS, COMMENT_CHECK_MIN_AGE_MS, checkComments, type CommentCheckDeps, type CommentWatch } from './check';
import { readBlueskyComments, readInstagramComments, readYouTubeComments } from './networks';

const NOTICE_LIMIT = 50;

export function commentTargets(targets: readonly LiveTarget[]): LiveTarget[] {
  const pick = (provider: LiveTarget['provider']): LiveTarget[] => targets.filter((target) => target.provider === provider);
  return [
    ...pick('youtube').filter((target) => !isPlaceholderProviderAccountId(target.accountId)),
    ...pick('bluesky').slice(0, COMMENT_CHECK_MAX_POSTS),
    ...pick('instagram').slice(0, COMMENT_CHECK_MAX_POSTS),
  ];
}

function laterOf(left: string, right: string): string {
  return Date.parse(left) > Date.parse(right) ? left : right;
}

function toWatch(row: Record<string, unknown>): CommentWatch | null {
  if (typeof row.id !== 'string' || typeof row.provider !== 'string' || typeof row.external_id !== 'string') return null;
  if (typeof row.seen_at !== 'string' || typeof row.new_count !== 'number') return null;
  return { id: row.id, provider: row.provider, externalId: row.external_id, seenAt: row.seen_at, newCount: row.new_count };
}

export function commentCheckDeps(supabase: SupabaseClient): CommentCheckDeps {
  return {
    async claim(userId, now) {
      const { data, error } = await supabase.from('user_profiles').select('comments_checked_at').eq('id', userId).maybeSingle();
      if (error) throw new Error(`comment check lookup failed: ${error.message}`);
      if (!data) return null;
      const previous = typeof data.comments_checked_at === 'string' ? data.comments_checked_at : null;
      if (previous !== null && now.getTime() - Date.parse(previous) < COMMENT_CHECK_MIN_AGE_MS) return null;
      const update = supabase.from('user_profiles').update({ comments_checked_at: now.toISOString() }).eq('id', userId);
      const { data: claimed, error: claimError } = await (previous === null
        ? update.is('comments_checked_at', null)
        : update.eq('comments_checked_at', previous)
      ).select('id');
      if (claimError) throw new Error(`comment check claim failed: ${claimError.message}`);
      return Array.isArray(claimed) && claimed.length > 0 ? { previous } : null;
    },
    async listTargets(userId) {
      return commentTargets(liveTargets(await loadLivePosts(supabase, userId, { personaId: null })));
    },
    async watch(userId, targets, since) {
      const { error } = await supabase.from('post_comment_notices').upsert(
        targets.map((target) => ({
          user_id: userId,
          post_id: target.postId,
          provider: target.provider,
          account_id: target.accountId,
          external_id: target.externalId,
          seen_at: laterOf(target.publishedAt, since),
        })),
        { onConflict: 'post_id,provider,external_id', ignoreDuplicates: true },
      );
      if (error) throw new Error(`comment watch write failed: ${error.message}`);
      const { data, error: readError } = await supabase
        .from('post_comment_notices')
        .select('id, provider, external_id, seen_at, new_count')
        .eq('user_id', userId)
        .in('post_id', [...new Set(targets.map((target) => target.postId))])
        .limit(1000);
      if (readError) throw new Error(`comment watch lookup failed: ${readError.message}`);
      return (Array.isArray(data) ? data : []).map(toWatch).filter((watch): watch is CommentWatch => watch !== null);
    },
    readYouTube: readYouTubeComments,
    readBluesky: readBlueskyComments,
    readInstagram: readInstagramComments,
    async save(userId, watch, fresh) {
      const { error } = await supabase
        .from('post_comment_notices')
        .update({ new_count: fresh.count, latest_comment_at: fresh.latestAt })
        .eq('user_id', userId)
        .eq('id', watch.id)
        .eq('seen_at', watch.seenAt);
      if (error) throw new Error(`comment notice write failed: ${error.message}`);
    },
    now: () => new Date(),
    logger,
  };
}

function postLink(outcomes: unknown, provider: string, externalId: string): string | null {
  if (!Array.isArray(outcomes)) return null;
  const outcome: unknown = outcomes.find((entry) =>
    metricsTargets([entry]).targets.some((target) => target.provider === provider && target.externalId === externalId));
  const links = resolvePublishLinks([outcome]);
  return links.length === 0 ? null : links[0].url;
}

export async function listCommentNotices(supabase: SupabaseClient, userId: string): Promise<CommentNotice[]> {
  const { data, error } = await supabase
    .from('post_comment_notices')
    .select('id, post_id, provider, external_id, new_count, scheduled_posts(title, publish_outcomes)')
    .eq('user_id', userId)
    .gt('new_count', 0)
    .order('latest_comment_at', { ascending: false })
    .order('id', { ascending: true })
    .limit(NOTICE_LIMIT);
  if (error) throw new Error(`comment notices lookup failed: ${error.message}`);
  const notices: CommentNotice[] = [];
  for (const row of (Array.isArray(data) ? data : []) as unknown as Array<Record<string, unknown>>) {
    if (typeof row.id !== 'string' || typeof row.post_id !== 'string' || typeof row.external_id !== 'string') continue;
    if (!isSocialProvider(row.provider) || typeof row.new_count !== 'number') continue;
    const post = typeof row.scheduled_posts === 'object' && row.scheduled_posts !== null
      ? (row.scheduled_posts as { title?: unknown; publish_outcomes?: unknown })
      : {};
    notices.push({
      id: row.id,
      postId: row.post_id,
      provider: row.provider,
      title: typeof post.title === 'string' ? post.title : null,
      count: row.new_count,
      url: postLink(post.publish_outcomes, row.provider, row.external_id),
    });
  }
  return notices;
}

export async function refreshCommentNotices(supabase: SupabaseClient, userId: string): Promise<void> {
  try {
    await checkComments(commentCheckDeps(supabase), userId);
  } catch (error) {
    logger.warn('[comment-notices] check failed', {
      user_id: userId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
