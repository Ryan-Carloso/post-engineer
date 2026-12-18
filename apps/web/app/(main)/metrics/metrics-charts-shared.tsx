'use client';

import { useI18n } from '@/lib/i18n/provider';
import { Button } from '@/components/ui/button';
import { SectionCaption } from '@/components/ui/section-header';
import { EmptyState } from '@/components/ui/empty-state';
import { AlertIcon, ChartIcon, SpinnerIcon } from '@/lib/ui';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { isSocialProvider } from '@/lib/providers/registry';
import type { ChartMetric } from '@/lib/metrics/metrics-chart-data';

export const CARD_CLASS = 'rounded-2xl border border-hairline bg-card p-4 shadow-[0_8px_24px_rgba(20,32,51,0.04)] lg:p-5';

export type MetricLabelKey = 'metrics.chartsMetricViews' | 'metrics.chartsMetricEngagement' | 'metrics.chartsMetricLikes' | 'metrics.chartsMetricComments';

export const METRIC_LABEL_KEYS: Record<ChartMetric, MetricLabelKey> = {
  views: 'metrics.chartsMetricViews',
  engagement: 'metrics.chartsMetricEngagement',
  likes: 'metrics.chartsMetricLikes',
  comments: 'metrics.chartsMetricComments',
};

export function providerLabel(provider: string): string {
  return isSocialProvider(provider) ? PROVIDER_LABELS[provider] : provider;
}

export function useChartFormatters(): {
  formatNumber: (value: number) => string;
  formatCompact: (value: number) => string;
  formatPercent: (value: number) => string;
  } {
  const { locale } = useI18n();
  const numberLocale = locale === 'pt' ? 'pt-BR' : 'en-US';
  return {
    formatNumber: (value: number): string => value.toLocaleString(numberLocale),
    formatCompact: (value: number): string => new Intl.NumberFormat(numberLocale, { notation: 'compact' }).format(value),
    formatPercent: (value: number): string => new Intl.NumberFormat(numberLocale, { style: 'percent', maximumFractionDigits: 1 }).format(value),
  };
}

export function formatBarEndValue(value: unknown, format: (amount: number) => string): string {
  if (typeof value === 'number' && Number.isFinite(value)) return format(value);
  if (typeof value === 'string' && value !== '' && Number.isFinite(Number(value))) return format(Number(value));
  return '';
}

export function withoutViewsKey(count: number): 'metrics.chartsWithoutView' | 'metrics.chartsWithoutViews' {
  return count === 1 ? 'metrics.chartsWithoutView' : 'metrics.chartsWithoutViews';
}

export function withoutPublishDateKey(count: number): 'metrics.chartsWithoutPublishDateOne' | 'metrics.chartsWithoutPublishDate' {
  return count === 1 ? 'metrics.chartsWithoutPublishDateOne' : 'metrics.chartsWithoutPublishDate';
}

export function withoutMetricKey(count: number): 'metrics.chartsWithoutMetricOne' | 'metrics.chartsWithoutMetric' {
  return count === 1 ? 'metrics.chartsWithoutMetricOne' : 'metrics.chartsWithoutMetric';
}

export function TruncatedCaption({ truncated, limit }: { truncated: boolean; limit: number }): React.ReactElement | null {
  const { t } = useI18n();
  if (!truncated) return null;
  return <SectionCaption>{t('metrics.chartsTruncated', { limit })}</SectionCaption>;
}

export function ChartState({ isLoading, isError, isEmpty, onRetry, children }: { isLoading: boolean; isError: boolean; isEmpty: boolean; onRetry?: () => void; children: React.ReactNode }): React.ReactElement {
  const { t } = useI18n();
  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-muted-text" role="status" aria-label={t('metrics.chartsLoading')}>
        <SpinnerIcon />
        <span className="text-sm">{t('metrics.chartsLoading')}</span>
      </div>
    );
  }
  if (isError) {
    return (
      <EmptyState
        tone="error"
        icon={AlertIcon}
        description={t('metrics.loadError')}
        action={onRetry !== undefined ? (
          <Button type="button" size="sm" variant="outline" data-testid="metrics-charts-retry" onClick={onRetry}>
            {t('metrics.retry')}
          </Button>
        ) : undefined}
      />
    );
  }
  if (isEmpty) {
    return <EmptyState icon={ChartIcon} description={t('metrics.chartsEmpty')} />;
  }
  return <>{children}</>;
}
