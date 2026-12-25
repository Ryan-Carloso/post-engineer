'use client';

import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { AlertIcon, ChartIcon } from '@/lib/ui';
import { LoadingCenter } from '@/components/ui/loading-center';
import { EmptyState } from '@/components/ui/empty-state';
import { Card } from '@/components/ui/card';
import { StatTile } from '@/components/ui/stat-tile';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { type Last24hResponse, type Last24hRowView, type MetricsRowView } from '@/lib/metrics/metrics-query';
import { engagementOf, last24hTotals, skippedCount } from '@/lib/metrics/last-24h-query';
import { MetricsRow } from './metrics-row';
import { Button } from '@/components/ui/button';

export interface Last24hViewProps {
  isLoading: boolean;
  failed: boolean;
  data: Last24hResponse | null;
  filtered: boolean;
  onRetry: () => void;
  retrying: boolean;
  personaLabel: (id: string | null) => string;
  accountLabel: (id: string) => string;
  formatNumber: (value: number) => string;
  formatDate: (iso: string) => string;
  formatDateTime: (iso: string) => string;
}

export function Last24hView(props: Last24hViewProps): React.ReactElement {
  if (props.isLoading) {
    return (
      <LoadingCenter />
    );
  }
  if (props.failed || props.data === null) return <Last24hError onRetry={props.onRetry} retrying={props.retrying} />;
  if (props.data.rows.length === 0) return <Last24hEmpty {...props} data={props.data} />;
  return <Last24hResults {...props} data={props.data} />;
}

function Last24hError({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }): React.ReactElement {
  const { t } = useI18n();
  return (
    <Card as="section" padding="lg">
      <EmptyState
        tone="error"
        icon={AlertIcon}
        description={t('metrics.loadError')}
        action={<RetryButton label={t('metrics.retry')} onRetry={onRetry} retrying={retrying} />}
      />
    </Card>
  );
}

function RetryButton({ label, onRetry, retrying }: { label: string; onRetry: () => void; retrying: boolean }): React.ReactElement {
  return (
    <Button variant="ghost"
      type="button"
      data-testid="last-24h-retry"
      onClick={onRetry}
      disabled={retrying}
      className="rounded-xl border border-line bg-card px-4 py-2 text-sm font-semibold text-ink hover:bg-surface disabled:opacity-50"
    >
      {label}
    </Button>
  );
}

function Last24hEmpty({ data, filtered, formatDateTime }: Last24hViewProps & { data: Last24hResponse }): React.ReactElement {
  const { t } = useI18n();
  return (
    <Card as="section" padding="lg">
      <h2 className="mb-2 text-lg font-semibold tracking-tight text-ink">{t('metrics.tableTitle')}</h2>
      <AsOfLine asOf={data.asOf} formatDateTime={formatDateTime} />
      <EmptyState icon={ChartIcon} description={emptyMessage(t, filtered, skippedCount(data.skipped))} />
      <Last24hNotes data={data} />
    </Card>
  );
}

function emptyMessage(
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string,
  filtered: boolean,
  skipped: number,
): string {
  if (skipped > 0) return t('metrics.last24hSkipped', { count: skipped });
  if (filtered) return t('metrics.emptyFiltered');
  return t('metrics.last24hEmpty');
}

function Last24hResults(props: Last24hViewProps & { data: Last24hResponse }): React.ReactElement {
  const { t } = useI18n();
  const { data, formatNumber, formatDateTime } = props;
  const totals = last24hTotals(data.rows);
  const partial = data.rows.some((row) => row.views === null || engagementOf(row) === null);
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label={t('metrics.statVideos')} value={formatNumber(totals.videos)} amount={totals.videos} hint={t('metrics.statVideosHint')} />
        <StatTile
          label={t('metrics.statMeasurements')}
          value={formatNumber(totals.measurements)}
          amount={totals.measurements}
          hint={t('metrics.statMeasurementsHint')}
        />
        <StatTile label={t('metrics.statTotalViews')} value={shownTotal(totals.views, formatNumber, t('metrics.notReported'))} amount={totals.views} />
        <StatTile
          label={t('metrics.statEngagement')}
          value={shownTotal(totals.engagement, formatNumber, t('metrics.notReported'))}
          amount={totals.engagement}
          hint={totals.engagement === null ? undefined : t('metrics.statEngagementHint')}
        />
      </div>
      {partial && <p className="text-xs text-muted-text">{t('metrics.last24hPartial')}</p>}
      <Card as="section" padding="lg">
        <h2 className="mb-2 text-lg font-semibold tracking-tight text-ink">{t('metrics.tableTitle')}</h2>
        <AsOfLine asOf={data.asOf} formatDateTime={formatDateTime} />
        <ul className="divide-y divide-hairline">
          {data.rows.map((row) => (
            <Last24hRowItem key={`${row.postId}:${row.provider}:${row.externalId}`} row={row} {...props} />
          ))}
        </ul>
        <Last24hNotes data={data} />
      </Card>
    </>
  );
}

function shownTotal(
  value: number | null,
  formatNumber: (value: number) => string,
  missing: string,
): string {
  if (value === null) return missing;
  return formatNumber(value);
}

function AsOfLine({ asOf, formatDateTime }: { asOf: string | null; formatDateTime: (iso: string) => string }): React.ReactElement | null {
  const { t } = useI18n();
  if (asOf === null) return null;
  return <p className="mb-2 text-xs text-muted-text">{t('metrics.asOf', { date: formatDateTime(asOf) })}</p>;
}

function Last24hNotes({ data }: { data: Last24hResponse }): React.ReactElement {
  const { t } = useI18n();
  const skipped = skippedCount(data.skipped);
  return (
    <>
      {data.truncated && (
        <p className="mt-3 text-xs text-muted-text">{t('metrics.last24hTruncated')}</p>
      )}
      {data.rows.length > 0 && skipped > 0 && (
        <p className="mt-3 text-xs text-muted-text">{t('metrics.last24hSkipped', { count: skipped })}</p>
      )}
      {data.counterResets > 0 && (
        <p className="mt-3 text-xs text-muted-text">{t('metrics.last24hResets', { count: data.counterResets })}</p>
      )}
    </>
  );
}

function baselineKey(baseline: Last24hRowView['baseline']): TranslationKey {
  if (baseline === 'lifetime') return 'metrics.baselineLifetime';
  return 'metrics.baselineReading';
}

function asMetricsRow(row: Last24hRowView): MetricsRowView {
  return {
    postId: row.postId,
    personaId: row.personaId,
    provider: row.provider,
    accountId: row.accountId,
    externalId: row.externalId,
    publishedAt: row.publishedAt,
    views: row.views,
    likes: row.likes,
    comments: row.comments,
    saves: row.saves,
    collectedAt: row.collectedAt,
    ageHours: null,
    analyticsViews: null,
    engagedViews: null,
    stayedToWatchPct: null,
    averageViewDurationSeconds: null,
    averageViewPercentage: null,
    contentType: null,
    analyticsStatus: null,
    provisional: false,
  };
}

function Last24hRowItem({
  row,
  personaLabel,
  accountLabel,
  formatNumber,
  formatDate,
}: Last24hViewProps & { row: Last24hRowView }): React.ReactElement {
  const { t } = useI18n();
  return (
    <MetricsRow
      row={asMetricsRow(row)}
      title={`${PROVIDER_LABELS[row.provider]}, ${formatDate(row.publishedAt)}`}
      subtitle={`${personaLabel(row.personaId)}, ${accountLabel(row.accountId)}`}
      formatNumber={formatNumber}
      formatDate={formatDate}
      note={t(baselineKey(row.baseline))}
    />
  );
}
