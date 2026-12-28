import type { SocialProvider } from '@/lib/providers/registry';
import { sumDecimalStrings } from '@/lib/whop/whop-core';
import { PERSONA_SERIES_CUSTOM, PERSONA_SERIES_PRESET_DAYS } from './metrics-query';
import type {
  PersonaSeriesNetworkView,
  PersonaSeriesPostView,
  PersonaSeriesRange,
  PersonaSeriesWhopView,
} from './metrics-query';
import type { TargetSeries } from './youtube-series';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface PersonaSeriesComputed {
  days: string[];
  networks: PersonaSeriesNetworkView[];
  posts: PersonaSeriesPostView[];
}

export interface WhopSaleRow {
  kind: string;
  amount: string;
  currency: string;
  credited: boolean;
  created_at: string;
}

function dateOf(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10);
}

function dayStart(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`);
}

export function personaSeriesDays(periodDays: number, endDate: string): string[] {
  const end = dayStart(endDate);
  const days: string[] = [];
  for (let offset = periodDays - 1; offset >= 0; offset -= 1) {
    days.push(dateOf(end - offset * DAY_MS));
  }
  return days;
}

export function personaSeriesWindow(range: PersonaSeriesRange, today: string): { periodDays: number; endDate: string } {
  if (range.period !== PERSONA_SERIES_CUSTOM) {
    return { periodDays: PERSONA_SERIES_PRESET_DAYS[range.period], endDate: today };
  }
  return { periodDays: (dayStart(range.to) - dayStart(range.from)) / DAY_MS + 1, endDate: range.to };
}

function latestByProvider(series: readonly TargetSeries[]): Map<SocialProvider, string | null> {
  const latest = new Map<SocialProvider, string | null>();
  for (const entry of series) {
    const provider = entry.target.provider;
    let current = latest.get(provider) ?? null;
    if (entry.days !== null) {
      for (const day of entry.days) {
        if (day.views === null && day.likes === null && day.comments === null) continue;
        if (current === null || day.date > current) current = day.date;
      }
    }
    latest.set(provider, current);
  }
  return latest;
}

function reportedByProvider(series: readonly TargetSeries[]): Array<[SocialProvider, string | null]> {
  return [...latestByProvider(series.filter((entry) => entry.provisional !== true))]
    .filter(([, latest]) => latest !== null);
}

function addNullable(total: number | null, value: number | null): number | null {
  if (value === null) return total;
  return (total ?? 0) + value;
}

function engagementOf(day: { likes: number | null; comments: number | null }): number | null {
  return addNullable(addNullable(null, day.likes), day.comments);
}

type NetworkBuckets = { views: Array<number | null>; interactions: Array<number | null> };

function accumulateEntry(
  entry: TargetSeries,
  days: string[],
  inWindow: Set<string>,
  byProvider: Map<SocialProvider, NetworkBuckets>,
  postViews: Map<string, PersonaSeriesPostView>,
): void {
  const provider = entry.target.provider;
  let network = byProvider.get(provider);
  if (network === undefined) {
    network = { views: days.map(() => null), interactions: days.map(() => null) };
    byProvider.set(provider, network);
  }
  let gained = 0;
  if (entry.days !== null) {
    for (const day of entry.days) {
      if (!inWindow.has(day.date)) continue;
      const index = days.indexOf(day.date);
      network.views[index] = addNullable(network.views[index], day.views);
      network.interactions[index] = addNullable(network.interactions[index], engagementOf(day));
      gained += day.views ?? 0;
    }
  }
  if (gained <= 0) return;
  const key = `${entry.target.postId}:${provider}:${entry.target.externalId}`;
  const existing = postViews.get(key);
  if (existing === undefined) {
    postViews.set(key, {
      postId: entry.target.postId,
      provider,
      externalId: entry.target.externalId,
      publishedAt: entry.target.publishedAt,
      title: entry.target.title ?? null,
      views: gained,
    });
  } else {
    existing.views += gained;
  }
}

export function aggregatePersonaSeries(
  series: readonly TargetSeries[],
  periodDays: number,
  endDate: string,
  expectedProviders: readonly SocialProvider[] = [],
): PersonaSeriesComputed {
  const days = personaSeriesDays(periodDays, endDate);
  const inWindow = new Set(days);
  const byProvider = new Map<SocialProvider, NetworkBuckets>();
  const postViews = new Map<string, PersonaSeriesPostView>();

  for (const entry of series) accumulateEntry(entry, days, inWindow, byProvider, postViews);

  const dataThrough = new Map([
    ...latestByProvider(series.filter((entry) => entry.provisional === true)),
    ...reportedByProvider(series),
  ]);
  const expected = new Set(expectedProviders);
  const networks: PersonaSeriesNetworkView[] = [];
  for (const [provider, values] of byProvider) {
    const hasData = values.views.some((value) => value !== null)
      || values.interactions.some((value) => value !== null);
    if (!hasData && !expected.has(provider)) continue;
    networks.push({
      provider,
      views: values.views,
      interactions: values.interactions,
      dataThrough: dataThrough.get(provider) ?? null,
    });
  }
  for (const provider of expected) {
    if (byProvider.has(provider)) continue;
    networks.push({
      provider,
      views: days.map(() => null),
      interactions: days.map(() => null),
      dataThrough: dataThrough.get(provider) ?? null,
    });
  }
  networks.sort((a, b) => a.provider.localeCompare(b.provider));
  const posts = [...postViews.values()].sort(
    (a, b) => b.views - a.views || b.publishedAt.localeCompare(a.publishedAt) || a.postId.localeCompare(b.postId),
  );
  return { days, networks, posts };
}

const SALE_KINDS = new Set(['new_sale', 'renewal']);

export function aggregateWhopSales(
  rows: readonly WhopSaleRow[],
  days: readonly string[],
  connected: boolean,
): PersonaSeriesWhopView {
  const sales = days.map(() => 0);
  const amountsByCurrency = new Map<string, string[]>();
  let totalSales = 0;
  for (const row of rows) {
    if (!row.credited || !SALE_KINDS.has(row.kind)) continue;
    const index = days.indexOf(row.created_at.slice(0, 10));
    if (index === -1) continue;
    sales[index] += 1;
    totalSales += 1;
    let amounts = amountsByCurrency.get(row.currency);
    if (amounts === undefined) {
      amounts = [];
      amountsByCurrency.set(row.currency, amounts);
    }
    amounts.push(row.amount);
  }
  const revenue = [...amountsByCurrency.entries()]
    .map(([currency, amounts]) => ({ currency, gross: sumDecimalStrings(amounts) }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
  return { connected, days: [...days], sales, totalSales, revenue };
}
