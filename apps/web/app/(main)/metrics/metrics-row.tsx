'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { SpinnerIcon } from '@/lib/ui';
import { logClientError } from '@/lib/client-logger';
import { cn } from '@/lib/utils';
import { ProviderIcon } from '@/components/provider-icon';
import { LoadingCenter } from '@/components/ui/loading-center';
import type { MetricsRowView } from '@/lib/metrics/metrics-query';
import { useRetentionCurveQuery } from '@/lib/metrics/metrics-dashboard';
import { RetentionDropNote } from './retention-drop-note';
import { Badge } from '@/components/ui/badge';

function RetentionCurveLoadError(): React.ReactElement {
  const { t } = useI18n();
  return <p role="alert" className="text-xs text-destructive">{t('metrics.curveError')}</p>;
}

function chartLoadFailed(error: unknown): typeof RetentionCurveLoadError {
  logClientError('[metrics] retention chart failed to load', error);
  return RetentionCurveLoadError;
}

const RetentionCurveChart = dynamic(
  () => import('@/components/ui/retention-curve-chart').then((module) => module.RetentionCurveChart, chartLoadFailed),
  { loading: () => <LoadingCenter className="h-56 py-0" /> },
);

interface MetricsRowProps {
  row: MetricsRowView;
  title: string;
  subtitle: string;
  formatNumber: (value: number) => string;
  formatDate: (iso: string) => string;
  id?: string;
  note?: string;
}

export function MetricsRow({ row, title, subtitle, formatNumber, formatDate, id, note }: MetricsRowProps): React.ReactElement {
  const { t } = useI18n();
  const engagement = [
    row.likes === null ? null : t('metrics.likesValue', { count: formatNumber(row.likes) }),
    row.comments === null ? null : t('metrics.commentsValue', { count: formatNumber(row.comments) }),
    row.saves === null ? null : t('metrics.savesValue', { count: formatNumber(row.saves) }),
  ].filter((value): value is string => value !== null);
  return (
    <li id={id} tabIndex={-1} className="flex flex-col gap-2 py-3">
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface">
          <ProviderIcon provider={row.provider} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-ink">{title}</p>
          <p className="truncate text-xs text-muted-text">{subtitle}</p>
          <p className="text-xs text-muted-text">
            {t('metrics.tableCollected')} {formatDate(row.collectedAt)}
          </p>
        </div>
        <div className="max-w-2/5 shrink-0 text-right sm:max-w-none">
          <p className="text-base font-bold text-ink tabular-nums">
            {row.views === null ? t('metrics.notReported') : formatNumber(row.views)}
          </p>
          <p className="text-xs font-medium tracking-wide text-muted-text">{t('metrics.viewsLabel')}</p>
          {engagement.length > 0 && (
            <p className="mt-0.5 text-xs text-muted-text tabular-nums">{engagement.join(', ')}</p>
          )}
          {note !== undefined && <p className="text-xs text-muted-text">{note}</p>}
        </div>
      </div>
      {row.provider === 'youtube' && row.analyticsStatus !== null && <RetentionLine row={row} formatNumber={formatNumber} />}
    </li>
  );
}

function RetentionLine({ row, formatNumber }: Pick<MetricsRowProps, 'row' | 'formatNumber'>): React.ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (row.analyticsStatus === 'scope_missing') {
    return (
      <p className="pl-13 text-xs text-muted-text">
        — <Badge variant="warning">{t('metrics.reconnectNeeded')}</Badge>
      </p>
    );
  }
  if (row.analyticsStatus !== 'ok') {
    return <p className="pl-13 text-xs text-muted-text">{t('metrics.retentionUnavailable')}</p>;
  }
  const isLongForm = row.contentType === 'VIDEO_ON_DEMAND';
  return (
    <div className="flex flex-col gap-2 pl-13">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-soft">
        {row.engagedViews !== null && (
          <span className="tabular-nums">{t('metrics.engagedViewsValue', { count: formatNumber(row.engagedViews) })}</span>
        )}
        <span className="tabular-nums">
          {t('metrics.stayedToWatchDerived')}:{' '}
          <strong className="font-semibold text-ink">
            {row.stayedToWatchPct === null ? t('metrics.notReported') : `${formatNumber(row.stayedToWatchPct)}%`}
          </strong>
        </span>
        {row.provisional && <Badge variant="warning" title={t('metrics.provisionalHint')}>{t('metrics.provisional')}</Badge>}
        {isLongForm && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((current) => !current)}
            className="font-semibold text-ink underline-offset-4 hover:underline"
          >
            {t(open ? 'metrics.curveHide' : 'metrics.curveShow')}
          </button>
        )}
      </div>
      {row.contentType === 'SHORTS' && <p className="text-xs text-muted-text">{t('metrics.curveShortsNote')}</p>}
      {isLongForm && open && <RetentionCurvePanel accountId={row.accountId} videoId={row.externalId} />}
    </div>
  );
}

function RetentionCurvePanel({ accountId, videoId }: { accountId: string; videoId: string }): React.ReactElement {
  const { t } = useI18n();
  const curve = useRetentionCurveQuery(accountId, videoId, true);
  const result = curve.data;
  let body: React.ReactNode;
  if (curve.isLoading) {
    body = <p className="flex items-center gap-2 text-xs text-muted-text"><SpinnerIcon />{t('metrics.curveLoading')}</p>;
  } else if (curve.isError || result === undefined) {
    const reconnect = curve.isError && curve.error.reconnect;
    body = (
      <p role="alert" className={cn('text-xs', reconnect ? 'text-warning' : 'text-destructive')}>
        {t(reconnect ? 'metrics.reconnectTitle' : 'metrics.curveError')}
      </p>
    );
  } else if (result.points.length === 0) {
    body = <p className="text-xs text-muted-text">{t('metrics.curveEmpty')}</p>;
  } else {
    body = (
      <>
        <RetentionCurveChart
          points={result.points}
          watchingLabel={t('metrics.curveWatching')}
          relativeLabel={t('metrics.curveRelative')}
          axisLabel={(percent) => t('metrics.curveAxis', { percent })}
          dropMarker={result.drop === null ? null : { atRatio: result.drop.atRatio, label: t('metrics.curveDropMarker') }}
        />
        <RetentionDropNote drop={result.drop} />
      </>
    );
  }
  return <div className="rounded-xl border border-hairline bg-surface p-3">{body}</div>;
}
