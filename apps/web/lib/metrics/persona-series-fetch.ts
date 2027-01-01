import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { WhopStore, type WhopLedgerRow } from '@/lib/whop/whop-store';
import { getPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import type { SocialProvider } from '@/lib/providers/registry';
import type { PersonaSeriesQuery, PersonaSeriesResponse } from './metrics-query';
import { counterSeriesFor, loadLivePosts, youtubeSeriesFor } from './live-counts-store';
import { withProvisionalYouTubeDays } from './counter-series';
import { networkSiteUrls } from './network-site-url';
import { aggregatePersonaSeries, aggregateWhopSales, personaSeriesDays, personaSeriesWindow } from './persona-series';

export type PersonaSeriesComputed = Omit<PersonaSeriesResponse, 'success' | 'period'>;

const SALES_PAGE_SIZE = 500;
const SALES_MAX_ROWS = 5000;
const SNAPSHOT_BASELINE_DAYS = 7;

function dayAfter(date: string): string {
  const next = new Date(Date.parse(date + 'T00:00:00.000Z') + 86_400_000);
  return next.toISOString().slice(0, 10) + 'T00:00:00.000Z';
}

async function allSalesRows(store: WhopStore, personaIds: string[], sinceIso: string, untilIso: string): Promise<WhopLedgerRow[]> {
  const rows: WhopLedgerRow[] = [];
  for (let offset = 0; offset < SALES_MAX_ROWS; offset += SALES_PAGE_SIZE) {
    const page = await store.salesRows({ personaIds, sinceIso, untilIso, limit: SALES_PAGE_SIZE, offset });
    rows.push(...page);
    if (page.length < SALES_PAGE_SIZE) return rows;
  }
  return rows.slice(0, SALES_MAX_ROWS);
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
  const { periodDays, endDate } = personaSeriesWindow(query, new Date().toISOString().slice(0, 10));
  const days = personaSeriesDays(periodDays, endDate);
  const posts = await loadLivePosts(supabase, userId, { personaId: query.personaId });
  const maxPosts = posts.length;
  const [youtubeSeries, counterSeries, boundProviders] = await Promise.all([
    youtubeSeriesFor(supabase, userId, posts, null, { refresh: 'background', maxPosts }),
    counterSeriesFor(supabase, userId, posts, {
      refresh: 'background',
      maxPosts,
      since: personaSeriesDays(periodDays + SNAPSHOT_BASELINE_DAYS, endDate)[0],
      until: endDate,
    }),
    expectedProviders(supabase, userId, query.personaId),
  ]);
  const aggregated = aggregatePersonaSeries(
    withProvisionalYouTubeDays(youtubeSeries, counterSeries),
    periodDays,
    endDate,
    boundProviders,
  );
  const siteUrls = networkSiteUrls(posts);
  const computed = {
    ...aggregated,
    networks: aggregated.networks.map((network) => {
      const siteUrl = siteUrls.get(network.provider);
      return siteUrl === undefined ? network : { ...network, siteUrl };
    }),
  };

  const store = new WhopStore();
  const owned = await store.personaIdsOwnedBy(userId, [query.personaId]);
  if (owned.length === 0) {
    return { ...computed, whop: aggregateWhopSales([], days, false) };
  }
  const connection = await store.connectionForPersona(query.personaId);
  const rows = await allSalesRows(store, owned, `${days[0]}T00:00:00.000Z`, dayAfter(endDate));
  return { ...computed, whop: aggregateWhopSales(rows, days, connection !== null) };
}
