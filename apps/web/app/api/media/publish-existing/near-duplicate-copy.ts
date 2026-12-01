import type { SupabaseClient } from '@supabase/supabase-js';

import { isScopedApiKey, type PersonaScopeContext } from '@/lib/api-keys';
import {
  NEAR_DUPLICATE_COPY_MIN_SIMILARITY,
  NEAR_DUPLICATE_COPY_RECENT_POSTS,
  NEAR_DUPLICATE_COPY_WARNING_CODE,
  type NearDuplicateCopyWarning,
} from '@/lib/contracts/schedule-warnings';
import { copyText, findNearDuplicate, type CopyCandidate } from '@/lib/copy-similarity';
import { logger } from '@/lib/logger';
import { isUuid } from '@/lib/schedule-slot-id';

const COPY_COMPARISON_STATUSES = [
  'pending',
  'generating',
  'ready',
  'awaiting_approval',
  'publishing',
  'published',
] as const;

interface NearDuplicateCopyInput {
  userId: string;
  personaId: string | null;
  title: string;
  description: string;
  excludeScheduleId?: string;
}

function readablePersona(auth: PersonaScopeContext, personaId: string | null): { personaId: string | null } | null {
  if (personaId !== null && !isUuid(personaId)) return null;
  if (!isScopedApiKey(auth)) return { personaId };
  return personaId !== null && auth.personaIds.filter(isUuid).includes(personaId) ? { personaId } : null;
}

function toCandidate(row: unknown): CopyCandidate | null {
  if (typeof row !== 'object' || row === null) return null;
  const id: unknown = Reflect.get(row, 'id');
  const title: unknown = Reflect.get(row, 'title');
  const description: unknown = Reflect.get(row, 'description');
  if (typeof id !== 'string') return null;
  if (title !== null && typeof title !== 'string') return null;
  if (description !== null && typeof description !== 'string') return null;
  return { id, title, description };
}

function scheduleIdOf(row: unknown): string | null {
  if (typeof row !== 'object' || row === null) return null;
  const id: unknown = Reflect.get(row, 'id');
  return typeof id === 'string' ? id : null;
}

async function loadRecentCopy(
  supabase: SupabaseClient,
  userId: string,
  personaId: string | null,
  excludeScheduleId?: string,
): Promise<CopyCandidate[]> {
  const schedules = supabase.from('schedules').select('id').eq('user_id', userId);
  const { data: scheduleRows, error: schedulesError } = await (personaId === null
    ? schedules.is('persona_id', null)
    : schedules.eq('persona_id', personaId))
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(NEAR_DUPLICATE_COPY_RECENT_POSTS);
  if (schedulesError) throw schedulesError;
  const scheduleIds = (Array.isArray(scheduleRows) ? scheduleRows : [])
    .slice(0, NEAR_DUPLICATE_COPY_RECENT_POSTS)
    .map(scheduleIdOf)
    .filter((id): id is string => id !== null && id !== excludeScheduleId);
  if (scheduleIds.length === 0) return [];

  const { data: postRows, error: postsError } = await supabase
    .from('scheduled_posts')
    .select('id, title, description')
    .eq('user_id', userId)
    .in('schedule_id', scheduleIds)
    .in('status', [...COPY_COMPARISON_STATUSES])
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(NEAR_DUPLICATE_COPY_RECENT_POSTS);
  if (postsError) throw postsError;
  return (Array.isArray(postRows) ? postRows : [])
    .slice(0, NEAR_DUPLICATE_COPY_RECENT_POSTS)
    .map(toCandidate)
    .filter((candidate): candidate is CopyCandidate => candidate !== null);
}

export async function nearDuplicateCopyWarning(
  supabase: SupabaseClient,
  auth: PersonaScopeContext,
  input: NearDuplicateCopyInput,
): Promise<NearDuplicateCopyWarning | null> {
  const readable = readablePersona(auth, input.personaId);
  if (readable === null) return null;
  let candidates: CopyCandidate[];
  try {
    candidates = await loadRecentCopy(supabase, input.userId, readable.personaId, input.excludeScheduleId);
  } catch (error) {
    logger.error('[publish-existing] near-duplicate copy read failed', error, {
      userId: input.userId,
      personaId: readable.personaId,
    });
    return null;
  }
  const match = findNearDuplicate(copyText(input.title, input.description), candidates, NEAR_DUPLICATE_COPY_MIN_SIMILARITY);
  return match === null ? null : { code: NEAR_DUPLICATE_COPY_WARNING_CODE, similarPost: match };
}
