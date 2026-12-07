import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import {
  PERSONA_MEMORY_KINDS,
  type PersonaContextPost,
  type PersonaMemory,
  type PersonaMemoryKind,
} from '@/lib/contracts/persona-memory';

export const MEMORY_COLUMNS = 'id, persona_id, kind, content, source, pinned, created_at, updated_at';

function isKind(value: unknown): value is PersonaMemoryKind {
  return typeof value === 'string' && (PERSONA_MEMORY_KINDS as readonly string[]).includes(value);
}

export function memoryFromRow(row: unknown): PersonaMemory | null {
  if (typeof row !== 'object' || row === null) return null;
  const record = row as Record<string, unknown>;
  if (
    typeof record.id !== 'string' ||
    typeof record.persona_id !== 'string' ||
    !isKind(record.kind) ||
    typeof record.content !== 'string' ||
    typeof record.source !== 'string' ||
    typeof record.pinned !== 'boolean' ||
    typeof record.created_at !== 'string' ||
    typeof record.updated_at !== 'string'
  ) {
    return null;
  }
  return {
    id: record.id,
    personaId: record.persona_id,
    kind: record.kind,
    content: record.content,
    source: record.source,
    pinned: record.pinned,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
  };
}

function memoriesFromRows(rows: unknown): PersonaMemory[] {
  if (!Array.isArray(rows)) return [];
  return rows.map(memoryFromRow).filter((memory): memory is PersonaMemory => memory !== null);
}

export async function personaExists(supabase: SupabaseClient, userId: string, personaId: string): Promise<boolean | null> {
  const { data, error } = await supabase
    .from('personas')
    .select('id')
    .eq('id', personaId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    logger.error('[persona-memory] persona lookup failed', { personaId, code: error.code });
    return null;
  }
  return data !== null;
}

export async function listMemories(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  options: { kind?: PersonaMemoryKind; limit: number },
): Promise<{ memories: PersonaMemory[]; total: number } | null> {
  let query = supabase
    .from('persona_memories')
    .select(MEMORY_COLUMNS, { count: 'exact' })
    .eq('persona_id', personaId)
    .eq('user_id', userId);
  if (options.kind !== undefined) query = query.eq('kind', options.kind);
  const { data, error, count } = await query
    .order('pinned', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(options.limit);
  if (error) {
    logger.error('[persona-memory] list failed', { personaId, code: error.code });
    return null;
  }
  const memories = memoriesFromRows(data);
  return { memories, total: typeof count === 'number' ? count : memories.length };
}

interface MetricRow {
  post_id: unknown;
  provider: unknown;
  account_id: unknown;
  external_id: unknown;
  views: unknown;
  likes: unknown;
  comments: unknown;
}

type Totals = { views: number | null; likes: number | null; comments: number | null };

function maxOrNull(current: number | null, value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return current;
  return current === null ? value : Math.max(current, value);
}

function sumOrNull(left: number | null, right: number | null): number | null {
  if (left === null) return right;
  if (right === null) return left;
  return left + right;
}

function totalsByPost(rows: readonly MetricRow[]): Map<string, Totals> {
  const perTarget = new Map<string, { postId: string; totals: Totals }>();
  for (const row of rows) {
    if (typeof row.post_id !== 'string') continue;
    const key = `${row.post_id}:${String(row.provider)}:${String(row.account_id)}:${String(row.external_id)}`;
    const entry = perTarget.get(key) ?? { postId: row.post_id, totals: { views: null, likes: null, comments: null } };
    entry.totals = {
      views: maxOrNull(entry.totals.views, row.views),
      likes: maxOrNull(entry.totals.likes, row.likes),
      comments: maxOrNull(entry.totals.comments, row.comments),
    };
    perTarget.set(key, entry);
  }
  const byPost = new Map<string, Totals>();
  for (const { postId, totals } of perTarget.values()) {
    const current = byPost.get(postId) ?? { views: null, likes: null, comments: null };
    byPost.set(postId, {
      views: sumOrNull(current.views, totals.views),
      likes: sumOrNull(current.likes, totals.likes),
      comments: sumOrNull(current.comments, totals.comments),
    });
  }
  return byPost;
}

export async function recentPersonaPosts(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  limit: number,
): Promise<PersonaContextPost[] | null> {
  const schedules = await supabase.from('schedules').select('id').eq('user_id', userId).eq('persona_id', personaId);
  if (schedules.error) {
    logger.error('[persona-memory] schedule lookup failed', { personaId, code: schedules.error.code });
    return null;
  }
  const scheduleIds = (Array.isArray(schedules.data) ? schedules.data : [])
    .map((row: { id?: unknown }) => row.id)
    .filter((id): id is string => typeof id === 'string');
  if (scheduleIds.length === 0) return [];
  const posts = await supabase
    .from('scheduled_posts')
    .select('id, title, status, slot_at, published_at')
    .eq('user_id', userId)
    .in('schedule_id', scheduleIds)
    .order('slot_at', { ascending: false })
    .limit(limit);
  if (posts.error) {
    logger.error('[persona-memory] post lookup failed', { personaId, code: posts.error.code });
    return null;
  }
  const rows = (Array.isArray(posts.data) ? posts.data : []) as Array<Record<string, unknown>>;
  const postIds = rows.map((row) => row.id).filter((id): id is string => typeof id === 'string');
  if (postIds.length === 0) return [];
  const metrics = await supabase
    .from('post_metrics')
    .select('post_id, provider, account_id, external_id, views, likes, comments')
    .eq('user_id', userId)
    .in('post_id', postIds);
  if (metrics.error) logger.error('[persona-memory] metrics lookup failed', { personaId, code: metrics.error.code });
  const totals = totalsByPost(metrics.error ? [] : ((metrics.data ?? []) as MetricRow[]));
  return rows.flatMap((row) => {
    if (typeof row.id !== 'string' || typeof row.status !== 'string') return [];
    const total = totals.get(row.id);
    return [
      {
        id: row.id,
        title: typeof row.title === 'string' ? row.title : null,
        status: row.status,
        slotAt: typeof row.slot_at === 'string' ? row.slot_at : null,
        publishedAt: typeof row.published_at === 'string' ? row.published_at : null,
        views: total?.views ?? null,
        likes: total?.likes ?? null,
        comments: total?.comments ?? null,
      },
    ];
  });
}
