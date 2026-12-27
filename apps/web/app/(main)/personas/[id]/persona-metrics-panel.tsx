'use client';

import Link from 'next/link';
import { useId, useMemo } from 'react';
import { ChevronRight } from 'lucide-react';
import { ProviderIcon } from '@/components/provider-icon';
import { RollingNumber } from '@/components/motion/rolling-number';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DeferredLoading } from '@/components/ui/deferred-loading';
import { SectionHeader } from '@/components/ui/section-header';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useUrlState } from '@/hooks/use-url-state';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { useI18n } from '@/lib/i18n/provider';
import { LANGUAGE_TAGS } from '@/lib/relative-time';
import { usePersonaSeriesQuery } from '@/lib/metrics/persona-series-query';
import {
  PERSONA_SERIES_PERIODS,
  type PersonaSeriesPeriod,
  type PersonaSeriesPostView,
  type PersonaSeriesResponse,
} from '@/lib/metrics/metrics-query';
import { cn } from '@/lib/utils';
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

function isPeriod(value: string | null): value is PersonaSeriesPeriod {
  return value !== null && (PERSONA_SERIES_PERIODS as readonly string[]).includes(value);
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
        'relative h-auto flex-col items-start gap-1 rounded-none px-4 py-3.5 text-left focus-visible:ring-offset-0 focus-visible:ring-inset sm:px-5',
        selected ? 'text-ink hover:bg-transparent' : 'bg-surface/50 text-muted-text',
      )}
    >
      <span id={`${id}-label`} className="text-xs font-medium text-muted-text">{label}</span>
      <span id={`${id}-value`} className="text-2xl leading-8 font-semibold tracking-tight">
        <RollingNumber value={value} amount={amount} />
      </span>
      {selected ? <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-ink" /> : null}
    </Button>
  );
}

function metricTotal(data: PersonaSeriesResponse | null, metric: PersonaMetric): number | null {
  if (data === null) return null;
  if (metric === 'sales') return data.whop.totalSales;
  const values = data.networks.flatMap((network) => (metric === 'views' ? network.views : network.interactions));
  return values.some((value) => value !== null) ? sum(values) : null;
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
  if (state.kind === 'empty') return <p className="flex min-h-64 items-center justify-center text-center text-sm text-muted-text">{t('personaKit.noData')}</p>;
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
  const best = posts[0]?.views ?? 0;
  return (
    <section className="mt-10">
      <SectionHeader title={t('personaKit.viewsNow')} />
      {posts.length === 0 ? (
        <p className="mt-3 text-sm text-muted-text">{t('personaKit.noViewsNow')}</p>
      ) : (
        <ol className="mt-3 divide-y divide-line border-y border-line">
          {posts.map((post) => (
            <li key={`${post.postId}:${post.provider}:${post.externalId}`}>
              <Link
                href={`/posts/${post.postId}`}
                className="group/row flex items-center gap-3 px-2 py-2.5 transition-colors hover:bg-sunken"
              >
                <span className="flex shrink-0 [&_svg]:size-4"><ProviderIcon provider={post.provider} /></span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                  {post.title ?? `${PROVIDER_LABELS[post.provider]}, ${helpers.dayLabel(post.publishedAt.slice(0, 10))}`}
                </span>
                <span aria-hidden className="hidden h-1 w-24 shrink-0 overflow-hidden rounded-full bg-sunken group-hover/row:bg-line sm:block">
                  <span
                    className="block h-full rounded-full bg-muted-text"
                    style={{ width: `${best > 0 ? Math.round((post.views / best) * 100) : 0}%` }}
                  />
                </span>
                <span className="min-w-10 shrink-0 text-right text-sm font-semibold text-ink tabular-nums">
                  {helpers.formatNumber(post.views)}
                </span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-faint transition-colors group-hover/row:text-ink" />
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
  const periodParam = url.get('period');
  const metric: PersonaMetric = isMetric(metricParam) ? metricParam : 'views';
  const period: PersonaSeriesPeriod = isPeriod(periodParam) ? periodParam : '24h';
  const query = usePersonaSeriesQuery(personaId, period);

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
    { value: '24h' as const, label: t('personaKit.period24h') },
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
    return { kind: 'data', data, metric, series };
  };
  const body = bodyState();

  return (
    <div data-testid="persona-metrics-panel">
      <section aria-label={t('personaKit.results')}>
        <SectionHeader
          title={t('personaKit.results')}
          actions={(
            <SegmentedControl
              label={t('personaKit.periodLabel')}
              options={periodOptions}
              value={period}
              onChange={(value) => url.setParam('period', value === '24h' ? null : value)}
            />
          )}
        />
        <Card padding="none" variant="clipped" className="mt-3">
          <div role="group" aria-label={t('personaKit.metricLabel')} className="grid grid-cols-3 divide-x divide-line border-b border-line">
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
          <div className="p-4 sm:p-5">
            <PanelBody state={body} helpers={helpers} />
          </div>
        </Card>
      </section>
      {data !== null && !failed ? (
        <ViewsNowList posts={data.posts.slice(0, TOP_POSTS)} helpers={helpers} />
      ) : null}
    </div>
  );
}
