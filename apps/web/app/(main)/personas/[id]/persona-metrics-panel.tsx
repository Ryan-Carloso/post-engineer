'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { ProviderIcon } from '@/components/provider-icon';
import { RollingNumber } from '@/components/motion/rolling-number';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DeferredLoading } from '@/components/ui/deferred-loading';
import { useUrlState } from '@/hooks/use-url-state';
import { PROVIDER_LABELS } from '@/lib/account-options';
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

function Selector<T extends string>({
  label,
  options,
  value,
  onChange,
  children,
}: {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T | null;
  onChange: (value: T) => void;
  children?: React.ReactNode;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1 rounded-xl bg-sunken p-1">
      {options.map((option) => (
        <Button
          key={option.value}
          type="button"
          variant="ghost"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            'min-h-9 rounded-lg px-3 text-sm font-medium transition-colors',
            option.value === value ? 'bg-card text-ink shadow-sm hover:bg-card' : 'text-muted-text hover:text-ink',
          )}
        >
          {option.label}
        </Button>
      ))}
      {children}
    </div>
  );
}

interface SeriesNotes {
  noDailyData: string;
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
    return {
      key: network.provider,
      label: PROVIDER_LABELS[network.provider],
      color: PROVIDER_CHART_COLORS[network.provider],
      values,
      total: sum(values),
      hasData,
      note: networkNote(network.dataThrough, lastDay, notes),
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
    | { kind: 'data'; data: PersonaSeriesResponse; metric: PersonaMetric; series: PersonaChartSeries[]; bigTotal: number };
  helpers: PanelHelpers;
}) {
  const { t } = useI18n();
  if (state.kind === 'loading') return <DeferredLoading loading label={t('loading.page')} className="py-10" />;
  if (state.kind === 'error') {
    return (
      <div>
        <p role="alert" className="text-sm text-destructive">{t('metrics.loadError')}</p>
        <Button type="button" variant="outline" className="mt-3" onClick={state.onRetry}>
          {t('persona.tryAgain')}
        </Button>
      </div>
    );
  }
  if (state.kind === 'empty') return <p className="py-6 text-sm text-muted-text">{t('personaKit.noData')}</p>;
  const { data, metric, series, bigTotal } = state;
  return (
    <>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <p className="text-5xl font-semibold tracking-tight text-ink tabular-nums">
          <RollingNumber value={helpers.formatNumber(bigTotal)} amount={bigTotal} />
        </p>
        {metric === 'sales' && data.whop.revenue.length > 0 ? (
          <p className="flex flex-wrap items-baseline gap-x-2 pb-1.5 text-sm text-muted-text">
            <span>{t('personaKit.revenue')}:</span>
            {data.whop.revenue.map((row) => (
              <span key={row.currency} className="font-semibold text-ink">
                {row.gross} {row.currency.toUpperCase()}
              </span>
            ))}
          </p>
        ) : null}
      </div>
      <PersonaMetricsChart days={metric === 'sales' ? data.whop.days : data.days} series={series} dayLabel={helpers.dayLabel} formatNumber={helpers.formatNumber} noDayData={t('personaKit.noDayData')} />
    </>
  );
}

function ViewsNowList({ posts, helpers }: { posts: PersonaSeriesPostView[]; helpers: PanelHelpers }) {
  const { t } = useI18n();
  const best = posts[0]?.views ?? 0;
  return (
    <div className="mt-8">
      <h2 className="text-xl font-semibold tracking-tight text-ink">{t('personaKit.viewsNow')}</h2>
      {posts.length === 0 ? (
        <p className="mt-3 text-sm text-muted-text">{t('personaKit.noViewsNow')}</p>
      ) : (
        <ol className="mt-3">
          {posts.map((post) => (
            <li key={`${post.postId}:${post.provider}:${post.externalId}`}>
              <Link
                href={`/posts/${post.postId}`}
                className="-mx-2 flex min-h-14 items-center gap-3 rounded-xl p-2 hover:bg-card"
              >
                <span className="shrink-0 [&_svg]:size-5"><ProviderIcon provider={post.provider} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-medium text-ink">
                    {post.title ?? `${PROVIDER_LABELS[post.provider]}, ${helpers.dayLabel(post.publishedAt.slice(0, 10))}`}
                  </span>
                  <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-sunken">
                    <span
                      className="block h-full rounded-full"
                      style={{
                        width: `${best > 0 ? Math.round((post.views / best) * 100) : 0}%`,
                        backgroundColor: PROVIDER_CHART_COLORS[post.provider],
                      }}
                    />
                  </span>
                </span>
                <span className="shrink-0 text-base font-semibold text-ink tabular-nums">
                  {helpers.formatNumber(post.views)}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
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
      dataThrough: (date) => t('personaKit.dataThrough', { date: helpers.dayLabel(date) }),
    });
    const hasData = metric === 'sales'
      ? data.whop.totalSales > 0
      : series.some((entry) => entry.values.some((value) => value !== null));
    const hasAwaitingNetwork = metric !== 'sales' && data.networks.some((network) => network.dataThrough === null);
    if (!hasData && !hasAwaitingNetwork) return { kind: 'empty' };
    const bigTotal = metric === 'sales'
      ? data.whop.totalSales
      : series.reduce((total, entry) => total + entry.total, 0);
    return { kind: 'data', data, metric, series, bigTotal };
  };
  const body = bodyState();

  return (
    <section aria-label={t('personaKit.results')} data-testid="persona-metrics-panel">
      <Card as="section" className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Selector
            label={t('personaKit.metricLabel')}
            options={metricOptions}
            value={metric}
            onChange={(value) => url.setParam('metric', value === 'views' ? null : value)}
          />
          <Selector
            label={t('personaKit.periodLabel')}
            options={periodOptions}
            value={range.period === PERSONA_SERIES_CUSTOM ? null : range.period}
            onChange={(value) => url.setParams({ period: value === DEFAULT_RANGE.period ? null : value, from: null, to: null })}
          >
            <PersonaDateRange
              value={range.period === PERSONA_SERIES_CUSTOM ? range : null}
              onChange={({ from, to }) => url.setParams({ period: PERSONA_SERIES_CUSTOM, from, to })}
              dayLabel={helpers.dayLabel}
            />
          </Selector>
        </div>
        <PanelBody state={body} helpers={helpers} />
      </Card>
      {data !== null && !failed ? (
        <ViewsNowList posts={data.posts.slice(0, TOP_POSTS)} helpers={helpers} />
      ) : null}
    </section>
  );
}
