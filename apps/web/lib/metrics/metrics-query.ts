export {
  ANALYTICS_STATUSES,
  METRICS_FILTER_MAX_LENGTH,
  METRICS_NONE,
  isAnalyticsStatus,
  isCoverageReason,
  isFailureCategory,
  isHistoryMetricsWindow,
  isMetricsWindow,
  METRICS_WINDOWS,
  metricsSearchParams,
  parseLast24hQuery,
  parseMetricsQuery,
  parsePublishFailuresQuery,
  parseRetentionCurveQuery,
} from '@/lib/contracts/metrics';
export type {
  AnalyticsStatus,
  CoverageItem,
  CoverageNetworkTotal,
  CoverageReason,
  Last24hQuery,
  Last24hResponse,
  Last24hRowView,
  LiveCountView,
  MetricsQuery,
  MetricsResponse,
  MetricsRowView,
  MetricsWindow,
  FailureCategory,
  PublishFailureBar,
  PublishFailuresQuery,
  ReadableMetricsWindow,
} from '@/lib/contracts/metrics';
export {
  parsePersonaSeriesQuery,
  PERSONA_SERIES_CUSTOM,
  PERSONA_SERIES_MAX_DAYS,
  PERSONA_SERIES_PRESET_DAYS,
  parsePersonaSeriesRange,
} from '@/lib/contracts/persona-series';
export type {
  PersonaSeriesNetworkView,
  PersonaSeriesRange,
  PersonaSeriesPostView,
  PersonaSeriesQuery,
  PersonaSeriesResponse,
  PersonaSeriesWhopView,
} from '@/lib/contracts/persona-series';
import type { ReadableMetricsWindow } from '@/lib/contracts/metrics';

export const METRICS_ROW_LIMIT = 500;

export const METRICS_WINDOW_START_HOURS: Record<ReadableMetricsWindow, number> = {
  '24h': 24,
  '3d': 72,
  '7d': 168,
  '28d': 672,
};
export const METRICS_WINDOW_WIDTH_HOURS = 72;
export const METRICS_WINDOW_LOOKBACK_HOURS =
  Math.max(...Object.values(METRICS_WINDOW_START_HOURS)) + METRICS_WINDOW_WIDTH_HOURS;

export function metricsWindowRange(
  window: ReadableMetricsWindow,
  publishedAt: Date,
): { opensAt: Date; closesAt: Date } {
  const opensAt = new Date(publishedAt.getTime() + METRICS_WINDOW_START_HOURS[window] * 60 * 60 * 1000);
  const closesAt = new Date(opensAt.getTime() + METRICS_WINDOW_WIDTH_HOURS * 60 * 60 * 1000);
  return { opensAt, closesAt };
}

export const ANALYTICS_PROVISIONAL_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

export function stayedToWatchPct(engagedViews: number | null, views: number | null): number | null {
  if (engagedViews === null || views === null || views === 0) return null;
  return Math.round((engagedViews / views) * 1000) / 10;
}

export function numericOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

export function ageHoursOf(ageSeconds: unknown): number | null {
  const seconds = numericOrNull(ageSeconds);
  return seconds === null ? null : Math.round((seconds / 3600) * 10) / 10;
}

export function isProvisional(endDate: string | null, collectedAt: string): boolean {
  if (endDate === null) return false;
  const end = Date.parse(`${endDate}T00:00:00Z`);
  const collected = Date.parse(`${collectedAt.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(end) || Number.isNaN(collected)) return false;
  return end > collected - ANALYTICS_PROVISIONAL_DAYS * DAY_MS;
}
