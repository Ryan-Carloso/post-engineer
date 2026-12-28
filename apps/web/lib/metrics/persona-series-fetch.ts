import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { WhopStore, type WhopLedgerRow } from '@/lib/whop/whop-store';
import { getPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import type { SocialProvider } from '@/lib/providers/registry';
import { PERSONA_SERIES_PERIOD_DAYS, type PersonaSeriesQuery, type PersonaSeriesResponse } from './metrics-query';
import { counterSeriesFor, loadLivePosts, youtubeSeriesFor } from './live-counts-store';
import { withProvisionalYouTubeDays } from './counter-series';
import { aggregatePersonaSeries, aggregateWhopSales, personaSeriesDays } from './persona-series';

export type PersonaSeriesComputed = Omit<PersonaSeriesResponse, 'success' | 'period'>;

const SALES_PAGE_SIZE = 500;
const SNAPSHOT_BASELINE_DAYS = 7;

async function allSalesRows(store: WhopStore, personaIds: string[], sinceIso: string): Promise<WhopLedgerRow[]> {
  const rows: WhopLedgerRow[] = [];
  for (let offset = 0; ; offset += SALES_PAGE_SIZE) {
    const page = await store.salesRows({ personaIds, sinceIso, limit: SALES_PAGE_SIZE, offset });
    rows.push(...page);
    if (page.length < SALES_PAGE_SIZE) return rows;
  }
}

async function expectedProviders(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
): Promise<SocialProvider[]> {
  const defaults = await getPersonaDefaultAccounts(supabase, personaId, userId).catch((error) => {
    if ((error as { code?: string }).code === 'PERSONA_NOT_FOUND') return null;
    throw error;
  });
  if (defaults === null) return [];
  return (Object.entries(defaults) as Array<[SocialProvider, string[]]>)
    .filter(([, accountIds]) => accountIds.length > 0)
    .map(([provider]) => provider);
}

export async function fetchPersonaSeries(
  supabase: SupabaseClient,
  userId: string,
  query: PersonaSeriesQuery,
): Promise<PersonaSeriesComputed> {
  const periodDays = PERSONA_SERIES_PERIOD_DAYS[query.period];
  const posts = await loadLivePosts(supabase, userId, { personaId: query.personaId });
  const maxPosts = posts.length;
  const [youtubeSeries, counterSeries, boundProviders] = await Promise.all([
    youtubeSeriesFor(supabase, userId, posts, null, { refresh: 'background', maxPosts }),
    counterSeriesFor(supabase, userId, posts, {
      refresh: 'background',
      maxPosts,
      lookbackDays: periodDays + SNAPSHOT_BASELINE_DAYS,
    }),
    expectedProviders(supabase, userId, query.personaId),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const computed = aggregatePersonaSeries(
    withProvisionalYouTubeDays(youtubeSeries, counterSeries),
    periodDays,
    today,
    boundProviders,
  );

  const whopDays = personaSeriesDays(periodDays, today);
  const store = new WhopStore();
  const owned = await store.personaIdsOwnedBy(userId, [query.personaId]);
  if (owned.length === 0) {
    return { ...computed, whop: aggregateWhopSales([], whopDays, false) };
  }
  const connection = await store.connectionForPersona(query.personaId);
  const rows = await allSalesRows(store, owned, `${whopDays[0]}T00:00:00.000Z`);
  return { ...computed, whop: aggregateWhopSales(rows, whopDays, connection !== null) };
}
