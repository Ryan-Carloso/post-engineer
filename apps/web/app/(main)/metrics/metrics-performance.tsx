'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { useMounted } from '@/hooks/use-mounted';
import { useUrlState } from '@/hooks/use-url-state';
import { usePersonasQuery, useSocialAccountsQuery } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { AlertIcon, ChartIcon } from '@/lib/ui';
import { LoadingCenter } from '@/components/ui/loading-center';
import { EmptyState } from '@/components/ui/empty-state';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card } from '@/components/ui/card';
import { StatTile } from '@/components/ui/stat-tile';
import { PROVIDER_LABELS, accountOption } from '@/lib/account-options';
import { SOCIAL_PROVIDERS, isSocialProvider } from '@/lib/providers/registry';
import type { SocialProvider } from '@/lib/contracts/providers';
import {
  METRICS_NONE,
  METRICS_ROW_LIMIT,
  type Last24hResponse,
  type MetricsQuery,
  type MetricsRowView,
  type MetricsWindow,
} from '@/lib/metrics/metrics-query';
import { sortByViews, summarize, useMetricsQuery, type MetricsFetchResult } from '@/lib/metrics/metrics-dashboard';
import { sparkline, type SparklineTrend } from '@/lib/metrics/metrics-sparkline-data';
import { toLast24hQuery, useLast24hQuery, type Last24hFetchResult } from '@/lib/metrics/last-24h-query';
import { toPublishFailuresQuery, usePublishFailuresQuery } from '@/lib/metrics/publish-failures-query';
import type { FailurePeriod } from '@/lib/metrics/metrics-query';
import { MetricsRow } from './metrics-row';
import { MetricsCharts, MetricsViewToggle, rowElementId, type MetricsView } from './metrics-charts';
import { MetricsCoverageCard } from './metrics-coverage-card';
import { LiveCountList } from './live-count-list';
import { SectionCaption } from '@/components/ui/section-header';
import {
  ActiveFilterChips,
  EMPTY_FILTERS,
  MetricsFilterSheet,
  type MetricsFilterPatch,
} from './metrics-filters';
import { Last24hView } from './last-24h-view';
import { Button } from '@/components/ui/button';

type MetricsPeriod = 'last24h' | MetricsWindow;

const PERIODS: readonly MetricsPeriod[] = ['last24h', '3d', '7d', '28d'];

const PERIOD_LABEL: Record<MetricsPeriod, TranslationKey> = {
  last24h: 'metrics.last24h',
  '3d': 'metrics.windowFirst3d',
  '7d': 'metrics.windowFirst7d',
  '28d': 'metrics.windowFirst28d',
};

const TREND_HINT_KEYS: Record<SparklineTrend, TranslationKey> = {
  rising: 'metrics.sparklineRising',
  flat: 'metrics.sparklineFlat',
  falling: 'metrics.sparklineFalling',
};

function isMetricsPeriod(value: string): value is MetricsPeriod {
  return (PERIODS as readonly string[]).includes(value);
}

function metricsSuccess(result: MetricsFetchResult | undefined): Extract<MetricsFetchResult, { success: true }> | null {
  if (result === undefined || !result.success) return null;
  return result;
}

function metricsFailed(isError: boolean, result: MetricsFetchResult | undefined): boolean {
  return isError || (result !== undefined && !result.success);
}

function last24hFailed(isError: boolean, result: Last24hFetchResult | undefined): boolean {
  return isError || result?.success === false;
}

function last24hData(result: Last24hFetchResult | undefined): Last24hResponse | null {
  if (result === undefined || !result.success) return null;
  return result;
}

function queryPending(isLoading: boolean, isError: boolean, data: unknown): boolean {
  return isLoading || (data === undefined && !isError);
}

function hasMetricFilter(query: MetricsQuery): boolean {
  return query.accountId !== null || query.provider !== null;
}

function personaText(id: string | null, names: ReadonlyMap<string, string>, missing: string, unknown: string): string {
  if (id === null || id === METRICS_NONE) return missing;
  return names.get(id) ?? unknown;
}

function localeTag(locale: string): string {
  if (locale === 'pt') return 'pt-BR';
  return 'en-US';
}

function formatMetricNumber(value: number, locale: string): string {
  return value.toLocaleString(localeTag(locale));
}

function formatMetricDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(localeTag(locale), { dateStyle: 'medium' });
}

function formatMetricDateTime(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(localeTag(locale), { dateStyle: 'medium', timeStyle: 'short' });
}

function metricRowTitle(row: MetricsRowView, formatDate: (iso: string) => string): string {
  return `${PROVIDER_LABELS[row.provider]}, ${formatDate(row.collectedAt)}`;
}

function trendText(trend: SparklineTrend | null, t: (key: TranslationKey) => string): string | undefined {
  if (trend === null) return undefined;
  return t(TREND_HINT_KEYS[trend]);
}

function periodCaption(period: MetricsPeriod): TranslationKey {
  if (period === 'last24h') return 'metrics.last24hCaption';
  return 'metrics.windowCaption';
}

function scrollToMetricRow(row: MetricsRowView, setView: (view: MetricsView) => void): void {
  setView('list');
  window.requestAnimationFrame(() => {
    const target = document.getElementById(rowElementId(row));
    target?.scrollIntoView({ block: 'center' });
    target?.focus({ preventScroll: true });
  });
}

function listedFilters(query: MetricsQuery): Array<{ key: keyof MetricsFilterPatch; label: string }> {
  if (query.provider === null) return [];
  return [{ key: 'provider', label: PROVIDER_LABELS[query.provider] }];
}

function readMetricsPeriod(get: (key: string) => string | null): MetricsPeriod {
  const value = get('period');
  if (value === null || !isMetricsPeriod(value)) return 'last24h';
  return value;
}

function readMetricsProvider(get: (key: string) => string | null): SocialProvider | null {
  const value = get('provider');
  if (value === null || !isSocialProvider(value)) return null;
  return value;
}

function readMetricsView(get: (key: string) => string | null): MetricsView {
  return get('display') === 'list' ? 'list' : 'chart';
}

function readFailuresPeriod(get: (key: string) => string | null): FailurePeriod {
  return get('failures') === '7d' ? '7d' : '28d';
}

function useMetricsPerformance(personaId: string) {
  const { t, locale } = useI18n();
  const url = useUrlState();
  const period = readMetricsPeriod(url.get);
  const provider = readMetricsProvider(url.get);
  const query: MetricsQuery = { window: period === 'last24h' ? '3d' : period, personaId, accountId: null, provider, postId: null };
  const mounted = useMounted();
  const view = readMetricsView(url.get);
  const failuresPeriod = readFailuresPeriod(url.get);
  const setPeriod = (value: string): void => {
    if (!isMetricsPeriod(value)) return;
    url.setParam('period', value);
  };
  const setView = (next: MetricsView): void => {
    url.setParam('display', next === 'chart' ? null : next);
  };
  const applyFilters = (filters: MetricsFilterPatch): void => {
    url.setParam('provider', filters.provider);
  };
  const setFailuresPeriod = (next: FailurePeriod): void => {
    url.setParam('failures', next);
  };
  const metricsQuery = useMetricsQuery(query, { enabled: period !== 'last24h' });
  const last24hQuery = useLast24hQuery(toLast24hQuery(query), { enabled: period === 'last24h' });
  const publishFailuresQuery = usePublishFailuresQuery(toPublishFailuresQuery(query, failuresPeriod), {
    enabled: period !== 'last24h',
  });
  const personasQuery = usePersonasQuery();
  const accountsQuery = useSocialAccountsQuery();

  const personaNames = useMemo(
    () => new Map((personasQuery.data ?? []).map((persona) => [persona.id, persona.name])),
    [personasQuery.data],
  );
  const accounts = useMemo(() => (accountsQuery.data?.accounts ?? []).map(accountOption), [accountsQuery.data]);
  const accountLabels = useMemo(() => new Map(accounts.map((account) => [account.id, account.label])), [accounts]);
  const result = metricsQuery.data;
  const data = metricsSuccess(result);
  const rows = useMemo(() => (data === null ? [] : data.rows), [data]);
  const sorted = useMemo(() => sortByViews(rows), [rows]);
  const tiles = useMemo(() => ({
    measurements: sparkline(rows, 'measurements'),
    views: sparkline(rows, 'views'),
    engagement: sparkline(rows, 'engagement'),
  }), [rows]);
  const providerOptions = useMemo(
    () => SOCIAL_PROVIDERS.map((provider) => ({ value: provider, label: PROVIDER_LABELS[provider] })),
    [],
  );
  const formatNumber = (value: number): string => formatMetricNumber(value, locale);
  const formatDate = (iso: string): string => formatMetricDate(iso, locale);
  const formatDateTime = (iso: string): string => formatMetricDateTime(iso, locale);

  return {
    t,
    query,
    applyFilters,
    period,
    setPeriod,
    effectiveView: mounted ? view : 'chart',
    setView,
    metricsQuery,
    last24hQuery,
    data,
    rows,
    sorted,
    summary: summarize(rows),
    tiles,
    live: data === null ? [] : data.live,
    coverage: data === null ? [] : data.coverage,
    coverageByNetwork: data === null ? [] : data.coverageByNetwork,
    coverageTruncated: data !== null && data.coverageTruncated,
    asOf: data === null ? null : data.asOf,
    failed: metricsFailed(metricsQuery.isError, result),
    last24hFailed: last24hFailed(last24hQuery.isError, last24hQuery.data),
    last24h: last24hData(last24hQuery.data),
    last24hLoading: queryPending(last24hQuery.isLoading, last24hQuery.isError, last24hQuery.data),
    accountLabels,
    providerOptions,
    filters: listedFilters(query),
    filtered: hasMetricFilter(query),
    formatNumber,
    formatDate,
    formatDateTime,
    labelPersona: (id: string | null): string => personaText(id, personaNames, t('metrics.noPersona'), t('metrics.unknownPersona')),
    needsReconnect: rows.some((row) => row.analyticsStatus === 'scope_missing'),
    publishFailures: {
      bars: publishFailuresQuery.data?.success ? publishFailuresQuery.data.bars : [],
      total: publishFailuresQuery.data?.success ? publishFailuresQuery.data.total : 0,
      truncated: publishFailuresQuery.data?.success ? publishFailuresQuery.data.truncated : false,
      isLoading: queryPending(publishFailuresQuery.isLoading, publishFailuresQuery.isError, publishFailuresQuery.data),
      isError: publishFailuresQuery.isError || publishFailuresQuery.data?.success === false,
      period: failuresPeriod,
      onPeriodChange: setFailuresPeriod,
    },
  };
}

type PerformanceModel = ReturnType<typeof useMetricsPerformance>;

export function MetricsPerformance({ personaId }: { personaId: string }): React.ReactElement {
  const model = useMetricsPerformance(personaId);
  return (
    <>
      <PerformanceToolbar model={model} />
      {model.period === 'last24h' ? <Last24hSection model={model} /> : <LifeWindowSection model={model} />}
    </>
  );
}

function PerformanceToolbar({ model }: { model: PerformanceModel }): React.ReactElement {
  return (
    <Card as="section" padding="lg" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs
          className="w-full sm:w-auto"
          value={model.period}
          onValueChange={model.setPeriod}
        >
          <TabsList className="grid h-auto w-full grid-cols-2 sm:inline-flex sm:h-10 sm:w-auto">
            {PERIODS.map((value) => (
              <TabsTrigger key={value} value={value}>{model.t(PERIOD_LABEL[value])}</TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <MetricsFilterSheet
          filters={{ provider: model.query.provider }}
          onApply={model.applyFilters}
          providerOptions={model.providerOptions}
        />
        {model.period !== 'last24h' && (
          <MetricsViewToggle value={model.effectiveView} onChange={model.setView} />
        )}
      </div>
      <p className="text-xs text-muted-text">{model.t(periodCaption(model.period))}</p>
      {model.filters.length > 0 && (
        <ActiveFilterChips
          filters={model.filters}
          onRemove={() => model.applyFilters({ provider: null })}
          onClearAll={() => model.applyFilters(EMPTY_FILTERS)}
        />
      )}
    </Card>
  );
}

function Last24hSection({ model }: { model: PerformanceModel }): React.ReactElement {
  return (
    <Last24hView
      isLoading={model.last24hLoading}
      failed={model.last24hFailed}
      data={model.last24h}
      filtered={model.filtered}
      onRetry={() => void model.last24hQuery.refetch()}
      retrying={model.last24hQuery.isFetching}
      personaLabel={model.labelPersona}
      accountLabel={(id) => model.accountLabels.get(id) ?? id}
      formatNumber={model.formatNumber}
      formatDate={model.formatDate}
      formatDateTime={model.formatDateTime}
    />
  );
}

function LifeWindowSection({ model }: { model: PerformanceModel }): React.ReactElement {
  const { t } = useI18n();
  return (
    <>
      {model.needsReconnect && <ReconnectBanner />}
      {model.rows.length > 0 && <LifeWindowTotals model={model} />}
      {model.live.length > 0 && (
        <Card as="section" padding="lg" aria-label={t('metrics.liveTitle')}>
          <h2 className="text-lg font-semibold tracking-tight text-ink">{t('metrics.liveTitle')}</h2>
          <SectionCaption>{t('metrics.liveCaption')}</SectionCaption>
          <LiveCountList
            className="mt-3"
            limit={10}
            live={model.live}
            label={(entry) => `${PROVIDER_LABELS[entry.provider]}, ${model.accountLabels.get(entry.accountId) ?? entry.accountId}`}
            formatNumber={model.formatNumber}
            formatDate={model.formatDateTime}
            unreadLabel={t('metrics.liveUnread')}
            readLabel={(date) => t('metrics.liveRead', { date })}
            perDayLabel={(count) => t('metrics.livePerDay', { count })}
            missingViewsLabel={t('metrics.notReported')}
          />
        </Card>
      )}
      {model.effectiveView === 'chart' ? <LifeWindowCharts model={model} /> : <LifeWindowList model={model} />}
      {model.data !== null && (
        <MetricsCoverageCard
          items={model.coverage}
          networks={model.coverageByNetwork}
          truncated={model.coverageTruncated}
          window={model.query.window}
          personaLabel={model.labelPersona}
          accountLabel={(id) => model.accountLabels.get(id) ?? id}
          formatDateTime={model.formatDateTime}
        />
      )}
    </>
  );
}

function LifeWindowCharts({ model }: { model: PerformanceModel }): React.ReactElement {
  return (
    <MetricsCharts
      rows={model.rows}
      isLoading={model.metricsQuery.isLoading}
      isError={model.failed}
      truncated={model.data !== null && model.data.truncated}
      personaLabel={model.labelPersona}
      rowTitle={(row) => metricRowTitle(row, model.formatDate)}
      onSelectRow={(row) => scrollToMetricRow(row, model.setView)}
      publishFailures={model.publishFailures}
      onRetry={() => void model.metricsQuery.refetch()}
    />
  );
}

function LifeWindowTotals({ model }: { model: PerformanceModel }): React.ReactElement {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <StatTile
        label={model.t('metrics.statMeasurements')}
        value={model.formatNumber(model.summary.measurements)}
        amount={model.summary.measurements}
        hint={trendText(model.tiles.measurements.trend, model.t) ?? model.t('metrics.statMeasurementsHint')}
        series={model.tiles.measurements.points}
      />
      <StatTile
        label={model.t('metrics.statTotalViews')}
        value={model.formatNumber(model.summary.views)}
        amount={model.summary.views}
        hint={trendText(model.tiles.views.trend, model.t)}
        series={model.tiles.views.points}
      />
      <StatTile
        label={model.t('metrics.statEngagement')}
        value={model.formatNumber(model.summary.engagement)}
        amount={model.summary.engagement}
        hint={trendText(model.tiles.engagement.trend, model.t) ?? model.t('metrics.statEngagementHint')}
        series={model.tiles.engagement.points}
      />
    </div>
  );
}

function LifeWindowList({ model }: { model: PerformanceModel }): React.ReactElement {
  return (
    <Card as="section" padding="lg">
      <h2 className="mb-2 text-lg font-semibold tracking-tight text-ink">{model.t('metrics.tableTitle')}</h2>
      {model.asOf !== null && (
        <p className="mb-2 text-xs text-muted-text">{model.t('metrics.asOf', { date: model.formatDateTime(model.asOf) })}</p>
      )}
      <LifeWindowListBody model={model} />
      {model.data !== null && model.data.truncated && (
        <p className="mt-3 text-xs text-muted-text">{model.t('metrics.truncated', { limit: METRICS_ROW_LIMIT })}</p>
      )}
    </Card>
  );
}

function LifeWindowListBody({ model }: { model: PerformanceModel }): React.ReactElement {
  if (model.metricsQuery.isLoading) {
    return <LoadingCenter />;
  }
  if (model.failed) {
    return (
      <EmptyState
        tone="error"
        icon={AlertIcon}
        description={model.t('metrics.loadError')}
        action={(
          <Button variant="ghost"
            type="button"
            data-testid="metrics-retry"
            onClick={() => void model.metricsQuery.refetch()}
            disabled={model.metricsQuery.isFetching}
            className="rounded-xl border border-line bg-card px-4 py-2 text-sm font-semibold text-ink hover:bg-surface disabled:opacity-50"
          >
            {model.t('metrics.retry')}
          </Button>
        )}
      />
    );
  }
  if (model.rows.length === 0) {
    const key = model.filtered ? 'metrics.emptyFiltered' : 'metrics.empty';
    return <EmptyState icon={ChartIcon} description={model.t(key)} />;
  }
  return (
    <ul className="divide-y divide-hairline">
      {model.sorted.map((row) => (
        <MetricsRow
          key={`${row.postId}:${row.provider}:${row.externalId}`}
          id={rowElementId(row)}
          row={row}
          title={metricRowTitle(row, model.formatDate)}
          subtitle={`${model.labelPersona(row.personaId)}, ${model.accountLabels.get(row.accountId) ?? row.accountId}`}
          formatNumber={model.formatNumber}
          formatDate={model.formatDate}
        />
      ))}
    </ul>
  );
}

function ReconnectBanner(): React.ReactElement {
  const { t } = useI18n();
  return (
    <section role="status" className="flex flex-col gap-3 rounded-2xl border border-warning/30 bg-warning-soft p-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="text-sm font-semibold text-warning">{t('metrics.reconnectTitle')}</p>
        <p className="mt-0.5 text-xs text-warning">{t('metrics.reconnectBody')}</p>
      </div>
      <Link href="/accounts" className="shrink-0 rounded-xl bg-card px-4 py-2 text-center text-sm font-semibold text-warning shadow-sm hover:bg-warning-soft">
        {t('metrics.reconnectAction')}
      </Link>
    </section>
  );
}
