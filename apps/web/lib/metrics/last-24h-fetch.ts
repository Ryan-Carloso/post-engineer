import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { computeLastDay, type Last24hComputed } from './last-24h';
import { loadLivePosts, youtubeSeriesFor } from './live-counts-store';
import type { Last24hQuery } from './metrics-query';

const EMPTY: Last24hComputed = {
  rows: [],
  totals: { views: 0, engagement: 0, videos: 0, measurements: 0 },
  skipped: { noBaseline: 0, stale: 0 },
  counterResets: 0,
  truncated: false,
  asOf: null,
};

export async function fetchLast24h(
  supabase: SupabaseClient,
  userId: string,
  query: Last24hQuery,
  options?: { personaIds?: ReadonlyArray<string> | null },
): Promise<Last24hComputed> {
  if (query.provider !== null && query.provider !== 'youtube') return EMPTY;
  const posts = await loadLivePosts(supabase, userId, {
    personaId: query.personaId,
    personaIds: options?.personaIds ?? null,
  });
  return computeLastDay(await youtubeSeriesFor(supabase, userId, posts, query.accountId, { refresh: 'background' }));
}
