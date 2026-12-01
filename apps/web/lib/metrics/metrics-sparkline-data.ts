import type { MetricsRowView } from './metrics-query';
import { bucketOverTime, localDayKey } from './metrics-chart-data';

export type SparklineMetric = 'measurements' | 'views' | 'engagement';

export type SparklineTrend = 'rising' | 'flat' | 'falling';

export interface Sparkline {
  points: number[];
  trend: SparklineTrend | null;
}

const TREND_FLAT_RATIO = 0.05;

function measurementCounts(rows: MetricsRowView[]): number[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const day = localDayKey(row.publishedAt);
    if (day === null) continue;
    totals.set(day, (totals.get(day) ?? 0) + 1);
  }
  return [...totals.entries()]
    .sort((left, right) => left[0].localeCompare(right[0]))
    .map((entry) => entry[1]);
}

export function sparkline(rows: MetricsRowView[], metric: SparklineMetric): Sparkline {
  const points = metric === 'measurements'
    ? measurementCounts(rows)
    : bucketOverTime(rows, metric).points.map((point) => point.value);
  return { points, trend: sparklineTrend(points) };
}

function mean(values: readonly number[]): number {
  let total = 0;
  for (const value of values) total += value;
  return total / values.length;
}

export function sparklineTrend(points: readonly number[]): SparklineTrend | null {
  if (points.length < 3) return null;
  const split = Math.floor(points.length / 2);
  const earlier = mean(points.slice(0, split));
  const later = mean(points.slice(split));
  const baseline = Math.max(Math.abs(earlier), Math.abs(later), 1);
  const change = (later - earlier) / baseline;
  if (change > TREND_FLAT_RATIO) return 'rising';
  if (change < -TREND_FLAT_RATIO) return 'falling';
  return 'flat';
}
