import type { MetricsRowView } from './metrics-query';

export type ChartMetric = 'views' | 'engagement' | 'likes' | 'comments';

export function rowMetricValue(row: MetricsRowView, metric: ChartMetric): number | null {
  if (metric === 'views') return row.views;
  if (metric === 'likes') return row.likes;
  if (metric === 'comments') return row.comments;
  if (row.likes === null && row.comments === null && row.saves === null) return null;
  return (row.likes ?? 0) + (row.comments ?? 0) + (row.saves ?? 0);
}

export function localDayKey(publishedAt: string, options: { timeZone?: string } = {}): string | null {
  const date = new Date(publishedAt);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: options.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: 'year' | 'month' | 'day'): string => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export interface PublishSlot {
  weekday: number;
  band: number;
}

const WEEKDAY_BY_SHORT_NAME: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function localPublishSlot(publishedAt: string, options: { timeZone?: string } = {}): PublishSlot | null {
  const date = new Date(publishedAt);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: options.timeZone,
    weekday: 'short',
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(date);
  const weekdayPart = parts.find((part) => part.type === 'weekday');
  const hourPart = parts.find((part) => part.type === 'hour');
  if (weekdayPart === undefined || hourPart === undefined) return null;
  const weekday = WEEKDAY_BY_SHORT_NAME[weekdayPart.value];
  const hourRaw = Number(hourPart.value);
  if (weekday === undefined || !Number.isFinite(hourRaw)) return null;
  return { weekday, band: Math.floor((hourRaw % 24) / 3) };
}

export function dayKeyToDate(day: string): Date {
  const [year, month, date] = day.split('-').map((part) => Number(part));
  return new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1, 12);
}

interface OverTimePoint {
  day: string;
  value: number;
}

export interface OverTimeBuckets {
  points: OverTimePoint[];
  withoutPublishDate: number;
  withoutMetricValue: number;
}

export function bucketOverTime(rows: MetricsRowView[], metric: ChartMetric): OverTimeBuckets {
  const totals = new Map<string, number>();
  let withoutPublishDate = 0;
  let withoutMetricValue = 0;
  for (const row of rows) {
    const day = localDayKey(row.publishedAt);
    if (day === null) {
      withoutPublishDate += 1;
      continue;
    }
    const value = rowMetricValue(row, metric);
    if (value === null) {
      withoutMetricValue += 1;
      continue;
    }
    totals.set(day, (totals.get(day) ?? 0) + value);
  }
  const points = [...totals.entries()]
    .map(([day, value]) => ({ day, value }))
    .sort((a, b) => a.day.localeCompare(b.day));
  return { points, withoutPublishDate, withoutMetricValue };
}

export type BreakdownGroup = 'provider' | 'persona';

export interface BreakdownItem {
  key: string;
  value: number;
}

export function breakdownBy(rows: MetricsRowView[], group: BreakdownGroup): BreakdownItem[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    if (row.views === null) continue;
    const key = group === 'provider' ? row.provider : (row.personaId ?? 'no-persona');
    totals.set(key, (totals.get(key) ?? 0) + row.views);
  }
  return [...totals.entries()]
    .map(([key, value]) => ({ key, value }))
    .sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
}

export function countWithoutViews(rows: MetricsRowView[]): number {
  return rows.filter((row) => row.views === null).length;
}

const TOP_VIDEOS_LIMIT = 10;

export interface ScatterPoint {
  row: MetricsRowView;
  provider: string;
  views: number;
  engagement: number;
  engagementRate: number;
}

interface ScatterProviderGroup {
  provider: string;
  points: ScatterPoint[];
}

export interface ViewsEngagementScatter {
  points: ScatterPoint[];
  byProvider: ScatterProviderGroup[];
  medianViews: number | null;
  medianEngagementRate: number | null;
  excluded: number;
}

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? null;
  return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

export function scatterViewsEngagement(rows: MetricsRowView[]): ViewsEngagementScatter {
  const groups = new Map<string, ScatterPoint[]>();
  let excluded = 0;
  for (const row of rows) {
    const engagement = rowMetricValue(row, 'engagement');
    if (row.views === null || row.views <= 0 || engagement === null) {
      excluded += 1;
      continue;
    }
    const point: ScatterPoint = {
      row,
      provider: row.provider,
      views: row.views,
      engagement,
      engagementRate: engagement / row.views,
    };
    const group = groups.get(row.provider);
    if (group === undefined) groups.set(row.provider, [point]);
    else group.push(point);
  }
  const byProvider = [...groups.entries()]
    .map(([provider, points]) => ({ provider, points }))
    .sort((a, b) => a.provider.localeCompare(b.provider));
  const points = byProvider.flatMap((group) => group.points);
  return {
    points,
    byProvider,
    medianViews: medianOf(points.map((point) => point.views)),
    medianEngagementRate: medianOf(points.map((point) => point.engagementRate)),
    excluded,
  };
}

const HEATMAP_WEEKDAYS = 7;
export const HEATMAP_BANDS = 8;
const HEATMAP_LEVELS = 5;

interface MedianHeatmapCell {
  weekday: number;
  band: number;
  median: number | null;
  count: number;
}

export interface MedianHeatmap {
  cells: MedianHeatmapCell[];
  minMedian: number | null;
  maxMedian: number | null;
  withoutPublishDate: number;
  withoutMetricValue: number;
}

export function heatmapLevel(median: number | null, minMedian: number | null, maxMedian: number | null): number {
  if (median === null || minMedian === null || maxMedian === null) return -1;
  if (maxMedian <= minMedian) return Math.floor(HEATMAP_LEVELS / 2);
  const level = Math.floor(((median - minMedian) / (maxMedian - minMedian)) * HEATMAP_LEVELS);
  return Math.min(HEATMAP_LEVELS - 1, Math.max(0, level));
}

function buildHeatmapCells(valuesByCell: ReadonlyMap<string, number[]>): MedianHeatmapCell[] {
  const cells: MedianHeatmapCell[] = [];
  for (let weekday = 0; weekday < HEATMAP_WEEKDAYS; weekday += 1) {
    for (let band = 0; band < HEATMAP_BANDS; band += 1) {
      const valuesEntry = valuesByCell.get(`${weekday}:${band}`);
      const values = valuesEntry === undefined ? [] : valuesEntry;
      cells.push({ weekday, band, median: medianOf(values), count: values.length });
    }
  }
  return cells;
}

export function medianHeatmapByPublishTime(
  rows: MetricsRowView[],
  metric: ChartMetric,
  options: { timeZone?: string } = {},
): MedianHeatmap {
  const valuesByCell = new Map<string, number[]>();
  let withoutPublishDate = 0;
  let withoutMetricValue = 0;
  for (const row of rows) {
    const slot = localPublishSlot(row.publishedAt, options);
    if (slot === null) {
      withoutPublishDate += 1;
      continue;
    }
    const value = rowMetricValue(row, metric);
    if (value === null) {
      withoutMetricValue += 1;
      continue;
    }
    const key = `${slot.weekday}:${slot.band}`;
    const values = valuesByCell.get(key);
    if (values === undefined) valuesByCell.set(key, [value]);
    else values.push(value);
  }
  const cells = buildHeatmapCells(valuesByCell);
  const medians = cells.flatMap((cell) => (cell.median === null ? [] : [cell.median]));
  return {
    cells,
    minMedian: medians.length === 0 ? null : Math.min(...medians),
    maxMedian: medians.length === 0 ? null : Math.max(...medians),
    withoutPublishDate,
    withoutMetricValue,
  };
}

export function topVideosByViews(
  rows: MetricsRowView[],
  limit: number = TOP_VIDEOS_LIMIT,
): Array<MetricsRowView & { views: number }> {
  return rows
    .filter((row): row is MetricsRowView & { views: number } => row.views !== null)
    .sort((a, b) => b.views - a.views || b.collectedAt.localeCompare(a.collectedAt))
    .slice(0, limit);
}
