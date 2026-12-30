'use client';

import Link from 'next/link';
import { useId, useMemo } from 'react';
import { ProviderIcon } from '@/components/provider-icon';
import { RollingNumber } from '@/components/motion/rolling-number';
import { Button } from '@/components/ui/button';
import { DeferredLoading } from '@/components/ui/deferred-loading';
import { SectionHeader } from '@/components/ui/section-header';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useUrlState } from '@/hooks/use-url-state';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { PROVIDER_POST_VIEWS } from '@/lib/contracts/providers';
import { useI18n } from '@/lib/i18n/provider';
import { LANGUAGE_TAGS } from '@/lib/relative-time';
import { usePersonaSeriesQuery } from '@/lib/metrics/persona-series-query';
import {
  PERSONA_SERIES_CUSTOM,
  parsePersonaSeriesRange,
  type PersonaSeriesPostView,
  type PersonaSeriesRange,
  type PersonaSeriesResponse,
} from '@/lib/metrics/metrics-query';
import { cn } from '@/lib/utils';
import { PersonaDateRange } from './persona-date-range';
import {
  PersonaMetricsChart,
  PROVIDER_CHART_COLORS,
  WHOP_CHART_COLOR,
  type PersonaChartSeries,
} from './persona-metrics-chart';

type PersonaMetric = 'views' | 'interactions' | 'sales';

const TOP_POSTS = 5;

function isMetric(value: string | null): value is PersonaMetric {
  return value === 'views' || value === 'interactions' || value === 'sales';
}

const DEFAULT_RANGE: PersonaSeriesRange = { period: '7d' };

function rangeFromUrl(get: (key: string) => string | null): PersonaSeriesRange {
  const parsed = parsePersonaSeriesRange(get('period'), get('from'), get('to'));
  return parsed.ok ? parsed.range : DEFAULT_RANGE;
}

function sum(values: readonly (number | null)[]): number {
  return values.reduce<number>((total, value) => total + (value ?? 0), 0);
}

function MetricTile({ label, value, amount, selected, onSelect }: {
  label: string;
  value: string;
  amount: number | null;
  selected: boolean;
  onSelect: () => void;
}) {
  const id = useId();
  return (
    <Button
      type="button"
      variant="ghost"
      aria-pressed={selected}
      aria-labelledby={`${id}-label`}
      aria-describedby={`${id}-value`}
      onClick={onSelect}
      className={cn(
        'h-auto flex-col items-start gap-0 rounded-lg p-0 text-left hover:bg-transparent',
        selected ? 'text-ink' : 'text-faint hover:text-muted-text',
      )}
    >
      <span id={`${id}-value`} className="text-3xl leading-10 font-semibold tracking-tight">
        <RollingNumber value={value} amount={amount} />
      </span>
      <span id={`${id}-label`} className={cn('text-sm font-normal', selected ? 'text-ink' : 'text-muted-text')}>{label}</span>
    </Button>
  );
}

function metricTotal(data: PersonaSeriesResponse | null, metric: PersonaMetric): number | null {
  if (data === null) return null;
  if (metric === 'sales') return data.whop.connected || data.whop.totalSales > 0 ? data.whop.totalSales : null;
  const values = data.networks.flatMap((network) => (metric === 'views' ? network.views : network.interactions));
  return values.some((value) => value !== null) ? sum(values) : null;
}

interface SeriesNotes {
  noDailyData: string;
  noViews: string;
  noViewsOpenSite: string;
  dataThrough: (date: string) => string;
}

function networkNote(dataThrough: string | null, lastDay: string | null, notes: SeriesNotes): string | undefined {
  if (dataThrough === null) return notes.noDailyData;
  if (lastDay !== null && dataThrough < lastDay) return notes.dataThrough(dataThrough);
  return undefined;
}

function chartSeries(data: PersonaSeriesResponse, metric: PersonaMetric, notes: SeriesNotes): PersonaChartSeries[] {
  if (metric === 'sales') {
    return [{
      key: 'whop',
      label: 'Whop',
      color: WHOP_CHART_COLOR,
      values: data.whop.sales,
      total: data.whop.totalSales,
      hasData: true,
    }];
  }
  const lastDay = data.days.at(-1) ?? null;
  return data.networks.map((network) => {
    const values = metric === 'views' ? network.views : network.interactions;
    const hasData = values.some((value) => value !== null);
    const viewsMissing = metric === 'views' && !hasData && PROVIDER_POST_VIEWS[network.provider] === 'not-reported';
    return {
      key: network.provider,
      label: PROVIDER_LABELS[network.provider],
      color: PROVIDER_CHART_COLORS[network.provider],
      values,
      total: sum(values),
      hasData,
      ...(viewsMissing
        ? { note: network.siteUrl === undefined ? notes.noViews : notes.noViewsOpenSite, siteUrl: network.siteUrl }
        : { note: networkNote(network.dataThrough, lastDay, notes) }),
    };
  });
}

interface PanelHelpers {
  formatNumber: (value: number) => string;
  dayLabel: (date: string) => string;
}

function PanelBody({
  state,
  helpers,
}: {
  state:
    | { kind: 'loading' }
    | { kind: 'error'; onRetry: () => void }
    | { kind: 'empty' }
    | { kind: 'data'; data: PersonaSeriesResponse; metric: PersonaMetric; series: PersonaChartSeries[] };
  helpers: PanelHelpers;
}) {
  const { t } = useI18n();
  if (state.kind === 'loading') return <DeferredLoading loading label={t('loading.page')} className="flex min-h-64 items-center justify-center" />;
  if (state.kind === 'error') {
    return (
      <div className="flex min-h-64 flex-col items-center justify-center text-center">
        <p role="alert" className="text-sm text-destructive">{t('metrics.loadError')}</p>
        <Button type="button" size="sm" variant="outline" className="mt-3" onClick={state.onRetry}>
          {t('persona.tryAgain')}
        </Button>
      </div>
    );
  }
  if (state.kind === 'empty') return <p className="flex min-h-40 items-center justify-center text-center text-sm text-muted-text">{t('personaKit.noData')}</p>;
  const { data, metric, series } = state;
  return (
    <>
      {metric === 'sales' && data.whop.revenue.length > 0 ? (
        <p className="mb-4 flex flex-wrap items-baseline gap-x-2 text-sm text-muted-text">
          <span>{t('personaKit.revenue')}:</span>
          {data.whop.revenue.map((row) => (
            <span key={row.currency} className="font-semibold text-ink tabular-nums">
              {row.gross} {row.currency.toUpperCase()}
            </span>
          ))}
        </p>
      ) : null}
      <PersonaMetricsChart days={metric === 'sales' ? data.whop.days : data.days} series={series} dayLabel={helpers.dayLabel} formatNumber={helpers.formatNumber} />
    </>
  );
}

function ViewsNowList({ posts, helpers }: { posts: PersonaSeriesPostView[]; helpers: PanelHelpers }) {
  const { t } = useI18n();
  return (
    <section className="mt-10">
      <SectionHeader title={t('personaKit.viewsNow')} />
      {posts.length === 0 ? (
        <p className="mt-3 text-sm text-muted-text">{t('personaKit.noViewsNow')}</p>
      ) : (
        <ol className="mt-2 divide-y divide-line">
          {posts.map((post) => (
            <li key={`${post.postId}:${post.provider}:${post.externalId}`}>
              <Link
                href={`/posts/${post.postId}`}
                className="flex items-center gap-3 py-3 transition-colors hover:bg-sunken"
              >
                <span className="flex shrink-0 [&_svg]:size-4"><ProviderIcon provider={post.provider} /></span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                  {post.title ?? `${PROVIDER_LABELS[post.provider]}, ${helpers.dayLabel(post.publishedAt.slice(0, 10))}`}
                </span>
                <span className="min-w-10 shrink-0 text-right text-sm font-semibold text-ink tabular-nums">
                  {helpers.formatNumber(post.views)}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function PersonaMetricsPanel({ personaId }: { personaId: string }): React.ReactElement {
  const { t, locale } = useI18n();
  const url = useUrlState();
  const metricParam = url.get('metric');
  const metric: PersonaMetric = isMetric(metricParam) ? metricParam : 'views';
  const range = rangeFromUrl(url.get);
  const query = usePersonaSeriesQuery(personaId, range);

  const helpers: PanelHelpers = {
    formatNumber: useMemo(
      () => (value: number) => value.toLocaleString(LANGUAGE_TAGS[locale]),
      [locale],
    ),
    dayLabel: useMemo(
      () => (date: string) => new Date(`${date}T00:00:00.000Z`).toLocaleDateString(LANGUAGE_TAGS[locale], {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      }),
      [locale],
    ),
  };

  const metricOptions = [
    { value: 'views' as const, label: t('personaKit.metricViews') },
    { value: 'interactions' as const, label: t('personaKit.metricInteractions') },
    { value: 'sales' as const, label: t('personaKit.metricSales') },
  ];
  const periodOptions = [
    { value: '7d' as const, label: t('personaKit.period7d') },
    { value: '30d' as const, label: t('personaKit.period30d') },
  ];

  const data = query.data?.success ? query.data : null;
  const failed = query.isError || (query.data !== undefined && !query.data.success);

  const bodyState = (): Parameters<typeof PanelBody>[0]['state'] => {
    if (query.isLoading) return { kind: 'loading' };
    if (failed || data === null) return { kind: 'error', onRetry: () => { void query.refetch(); } };
    const series = chartSeries(data, metric, {
      noDailyData: t('personaKit.noDailyData'),
      noViews: t('personaKit.noViews'),
      noViewsOpenSite: t('personaKit.noViewsOpenSite'),
      dataThrough: (date) => t('personaKit.dataThrough', { date: helpers.dayLabel(date) }),
    });
    const hasData = metric === 'sales'
      ? data.whop.connected || data.whop.totalSales > 0
      : series.some((entry) => entry.values.some((value) => value !== null));
    const hasAwaitingNetwork = metric !== 'sales' && data.networks.some((network) => (
      network.dataThrough === null || (metric === 'views' && PROVIDER_POST_VIEWS[network.provider] === 'not-reported')
    ));
    if (!hasData && !hasAwaitingNetwork) return { kind: 'empty' };
    return { kind: 'data', data, metric, series };
  };
  const body = bodyState();

  return (
    <div data-testid="persona-metrics-panel">
      <section aria-label={t('personaKit.results')}>
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-5">
          <div role="group" aria-label={t('personaKit.metricLabel')} className="flex flex-wrap gap-x-8 gap-y-3">
            {metricOptions.map((option) => {
              const total = metricTotal(failed ? null : data, option.value);
              return (
                <MetricTile
                  key={option.value}
                  label={option.label}
                  value={total === null ? '—' : helpers.formatNumber(total)}
                  amount={total}
                  selected={option.value === metric}
                  onSelect={() => url.setParam('metric', option.value === 'views' ? null : option.value)}
                />
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              label={t('personaKit.periodLabel')}
              options={periodOptions}
              value={range.period === PERSONA_SERIES_CUSTOM ? null : range.period}
              onChange={(value) => url.setParams({ period: value === DEFAULT_RANGE.period ? null : value, from: null, to: null })}
            />
            <PersonaDateRange
              value={range.period === PERSONA_SERIES_CUSTOM ? range : null}
              onChange={({ from, to }) => url.setParams({ period: PERSONA_SERIES_CUSTOM, from, to })}
              dayLabel={helpers.dayLabel}
            />
          </div>
        </div>
        <div className="mt-8">
          <PanelBody state={body} helpers={helpers} />
        </div>
      </section>
      {data !== null && !failed && (data.posts.length > 0 || body.kind !== 'empty') ? (
        <ViewsNowList posts={data.posts.slice(0, TOP_POSTS)} helpers={helpers} />
      ) : null}
    </div>
  );
}
