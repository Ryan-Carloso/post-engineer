import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { WhopStore } from '@/lib/whop/whop-store';
import { PERSONA_SERIES_PERIOD_DAYS, type PersonaSeriesQuery, type PersonaSeriesResponse } from './metrics-query';
import { loadLivePosts, youtubeSeriesFor } from './live-counts-store';
import { aggregatePersonaSeries, aggregateWhopSales } from './persona-series';

export type PersonaSeriesComputed = Omit<PersonaSeriesResponse, 'success' | 'period'>;

export async function fetchPersonaSeries(
  supabase: SupabaseClient,
  userId: string,
  query: PersonaSeriesQuery,
): Promise<PersonaSeriesComputed> {
  const periodDays = PERSONA_SERIES_PERIOD_DAYS[query.period];
  const posts = await loadLivePosts(supabase, userId, { personaId: query.personaId });
  const series = await youtubeSeriesFor(supabase, userId, posts, null, { refresh: 'background' });
  const today = new Date().toISOString().slice(0, 10);
  const computed = aggregatePersonaSeries(series, periodDays, today);

  const store = new WhopStore();
  const owned = await store.personaIdsOwnedBy(userId, [query.personaId]);
  if (owned.length === 0) {
    return { ...computed, whop: aggregateWhopSales([], computed.days, false) };
  }
  const connection = await store.connectionForPersona(query.personaId);
  const rows = await store.salesRows({
    personaIds: owned,
    sinceIso: `${computed.days[0]}T00:00:00.000Z`,
    limit: 500,
  });
  return { ...computed, whop: aggregateWhopSales(rows, computed.days, connection !== null) };
}
