'use client';

import { useMemo } from 'react';
import { AlertTriangle, FlaskConical } from 'lucide-react';
import { ProviderIcon } from '@/components/provider-icon';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { accountOption } from '@/lib/account-options';
import { useSocialAccountsQuery } from '@/lib/api';
import type { PromptComparisonResponse } from '@/lib/contracts/experiments';
import { METRICS_WINDOWS, type MetricsWindow } from '@/lib/contracts/metrics';
import { COMPARISON_ROW_LIMIT } from '@/lib/experiments/comparison-limits';
import { usePromptComparisonQuery } from '@/lib/experiments/comparison-query';
import { useExperimentTestsQuery } from '@/lib/experiments/tests-query';
import { MIN_COMPARED_VIDEOS, RECOMMENDED_VIDEOS_PER_PROMPT, sampleSizeTone, type SampleSizeTone } from '@/lib/experiments/prompt-comparison';
import { PromptViewsPlot } from './experiments-dot-plot';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { isSocialProvider } from '@/lib/providers/registry';
import { LoadingCenter } from '@/components/ui/loading-center';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { useUrlState } from '@/hooks/use-url-state';

type AccountView = PromptComparisonResponse['accounts'][number];
type PromptView = AccountView['prompts'][number];


const WINDOW_LABEL_KEYS: Record<MetricsWindow, TranslationKey> = {
  '3d': 'experiments.window3d',
  '7d': 'experiments.window7d',
  '28d': 'experiments.window28d',
};

const LABEL_KEYS: Record<PromptView['label'], TranslationKey> = {
  insufficient: 'experiments.labelInsufficient',
  no_signal: 'experiments.labelNoSignal',
  indicative: 'experiments.labelIndicative',
  clear: 'experiments.labelClear',
};

function labelVariant(prompt: PromptView): 'danger' | 'success' | 'warning' | 'muted' {
  if (prompt.label === 'clear') return prompt.direction === 'below' ? 'danger' : 'success';
  if (prompt.label === 'indicative') return 'warning';
  return 'muted';
}

function resultVariant(label: PromptView['label']): 'success' | 'warning' | 'muted' {
  if (label === 'clear') return 'success';
  if (label === 'indicative') return 'warning';
  return 'muted';
}

const SAMPLE_TONE: Record<SampleSizeTone, string> = {
  insufficient: 'font-semibold text-destructive',
  short: 'font-semibold text-warning',
  ready: 'font-semibold text-success',
};

export function ExperimentsView({ personaId }: { personaId: string }): React.ReactElement {
  const { t, locale } = useI18n();
  const url = useUrlState();
  const windowParam = url.get('window');
  const window: MetricsWindow = METRICS_WINDOWS.find((candidate) => candidate === windowParam) ?? '7d';
  const query = usePromptComparisonQuery(window, personaId);
  const testsQuery = useExperimentTestsQuery(personaId);
  const accountsQuery = useSocialAccountsQuery();
  const accountLabels = useMemo(
    () => new Map((accountsQuery.data?.accounts ?? []).map(accountOption).map((account) => [account.id, account.label])),
    [accountsQuery.data],
  );
  const result = query.data;
  const failed = query.isError || (result !== undefined && !result.success);
  const formatNumber = (value: number, digits = 0): string =>
    value.toLocaleString(locale === 'pt' ? 'pt-BR' : 'en-US', { maximumFractionDigits: digits });

  return (
    <div className="flex flex-col gap-5 lg:gap-6">
      <Card as="section" padding="lg" className="flex flex-col gap-3">
        <Tabs
          value={window}
          onValueChange={(value) => {
            const match = METRICS_WINDOWS.find((candidate) => candidate === value);
            if (match !== undefined) url.setParam('window', match);
          }}
        >
          <TabsList>
            {METRICS_WINDOWS.map((value) => (
              <TabsTrigger key={value} value={value}>{t(WINDOW_LABEL_KEYS[value])}</TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <p className="text-xs text-muted-text">{t('experiments.howItWorks', { min: MIN_COMPARED_VIDEOS, recommended: RECOMMENDED_VIDEOS_PER_PROMPT })}</p>
      </Card>

      {query.isLoading ? (
        <LoadingCenter />
      ) : failed || result === undefined || !result.success ? (
        <EmptyState
          tone="error"
          icon={AlertTriangle}
          title={t('experiments.title')}
          description={t('experiments.loadError')}
          action={(
            <Button variant="ghost"
              type="button"
              onClick={() => { void query.refetch(); }}
              disabled={query.isFetching}
              className="rounded-xl border border-line bg-card px-4 py-2 text-sm font-semibold text-ink hover:bg-surface disabled:opacity-50"
            >
              {t('experiments.retry')}
            </Button>
          )}
        />
      ) : result.accounts.length === 0 ? (
        <EmptyState icon={FlaskConical} title={t('experiments.title')} description={t('experiments.empty')} />
      ) : (
        <>
          {result.truncated && (
            <p className="text-xs text-warning">{t('experiments.truncated', { count: formatNumber(COMPARISON_ROW_LIMIT) })}</p>
          )}
          {result.accounts.map((account) => (
            <AccountCard
              key={`${account.provider}:${account.accountId}`}
              account={account}
              accountLabel={accountLabels.get(account.accountId) ?? account.accountId}
              formatNumber={formatNumber}
            />
          ))}
        </>
      )}
      {(testsQuery.isLoading || testsQuery.isError || (testsQuery.data !== undefined && testsQuery.data.length > 0)) && (
        <Card as="section" padding="lg" className="flex flex-col gap-3" data-testid="experiment-tests">
          <h2 className="text-sm font-semibold text-ink">{t('experiments.abTestsTitle')}</h2>
          {testsQuery.isLoading && <p className="text-xs text-muted-text">{t('experiments.abTestsLoading')}</p>}
          {testsQuery.isError && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-destructive">{t('experiments.abTestsLoadError')}</p>
              <Button variant="ghost"
                type="button"
                onClick={() => { void testsQuery.refetch(); }}
                disabled={testsQuery.isFetching}
                className="rounded-xl border border-line bg-card px-3 py-1.5 text-xs font-semibold text-ink hover:bg-surface disabled:opacity-50"
              >
                {t('experiments.retry')}
              </Button>
            </div>
          )}
          {testsQuery.data !== undefined && testsQuery.data.length > 0 && (
            <ul className="flex flex-col divide-y divide-hairline">
              {testsQuery.data.map((test) => (
                <li key={test.id} className="flex flex-wrap items-start justify-between gap-2 py-3" data-testid={`experiment-test-${test.id}`}>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink">
                      {`${test.variable}, ${test.variantA.name} vs ${test.variantB.name}`}
                    </p>
                    <p className="mt-1 text-xs text-muted-text">{test.hypothesis}</p>
                    <p className="mt-1 text-xs text-muted-text">
                      {`${test.status}, ${test.targetPerVariant} ${t('experiments.abTestsPerVariant')}`}
                    </p>
                  </div>
                  {test.result !== null && (
                    <Badge variant={resultVariant(test.result.label)}>
                      {t(LABEL_KEYS[test.result.label])}
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}

function AccountCard({ account, accountLabel, formatNumber }: {
  account: AccountView;
  accountLabel: string;
  formatNumber: (value: number, digits?: number) => string;
}): React.ReactElement {
  const { t } = useI18n();
  return (
    <Card as="section" padding="lg" className="flex flex-col gap-3" aria-label={accountLabel}>
      <header className="flex items-center gap-3">
        {isSocialProvider(account.provider) && (
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-sunken"><ProviderIcon provider={account.provider} /></span>
        )}
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-ink">{accountLabel}</h2>
          <p className="text-xs text-muted-text">
            {t('experiments.accountSummary', {
              videos: account.videos,
              views: account.baselineViews === null ? '—' : formatNumber(account.baselineViews),
            })}
          </p>
        </div>
      </header>
      <ul className="flex flex-col divide-y divide-hairline">
        {account.prompts.map((prompt) => (
          <PromptRow key={prompt.versionId ?? prompt.hash ?? prompt.slug ?? 'none'} prompt={prompt} baselineViews={account.baselineViews} formatNumber={formatNumber} />
        ))}
      </ul>
    </Card>
  );
}

function PromptRow({ prompt, baselineViews, formatNumber }: {
  prompt: PromptView;
  baselineViews: number | null;
  formatNumber: (value: number, digits?: number) => string;
}): React.ReactElement {
  const { t } = useI18n();
  const name = prompt.versionId === null ? t('experiments.noPrompt') : (prompt.title ?? prompt.slug ?? prompt.versionId);
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3">
      <div className="flex min-w-0 grow basis-60 flex-col gap-2">
        <div>
          <p className="truncate text-sm font-semibold text-ink">{name}</p>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-text">
            {prompt.slug !== null && <span className="truncate">{prompt.slug}</span>}
            {prompt.version !== null && <span>{t('experiments.version', { version: prompt.version })}</span>}
            {typeof prompt.hash === 'string' && <code className="font-mono" title={prompt.hash}>{`#${prompt.hash.slice(0, 8)}`}</code>}
            {prompt.source === 'official' && <Badge variant="outline">{t('experiments.official')}</Badge>}
            <span>{t('experiments.videos', { count: prompt.videos })}</span>
          </p>
        </div>
        <PromptViewsPlot
          views={prompt.views}
          medianViews={prompt.medianViews}
          baselineViews={baselineViews}
          label={t('experiments.chartLabel', { name })}
          medianLabel={t('experiments.medianMark')}
          baselineLabel={t('experiments.baselineMark')}
        />
        <p className={cn('text-xs', SAMPLE_TONE[sampleSizeTone(prompt.videos)])}>
          {t('experiments.sampleCount', { count: formatNumber(prompt.videos), min: MIN_COMPARED_VIDEOS, recommended: RECOMMENDED_VIDEOS_PER_PROMPT })}
        </p>
        {prompt.versionId !== null && (
          <p className={cn('text-xs', prompt.publishFailures.failed > 0 ? 'text-destructive' : 'text-muted-text')}>
            {prompt.publishFailures.attempted === 0
              ? t('experiments.publishFailuresNone')
              : t('experiments.publishFailures', {
                failed: formatNumber(prompt.publishFailures.failed),
                attempted: formatNumber(prompt.publishFailures.attempted),
              })}
          </p>
        )}
      </div>
      <div className="flex items-center gap-4">
        <dl className="flex items-center gap-4 text-right">
          <div>
            <dt className="text-xs text-muted-text">{t('experiments.medianViews')}</dt>
            <dd className="text-sm font-semibold text-ink tabular-nums">{prompt.medianViews === null ? '—' : formatNumber(prompt.medianViews)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-text">{t('experiments.lift')}</dt>
            <dd className="text-sm font-semibold text-ink tabular-nums">
              {prompt.lift === null ? '—' : t('experiments.liftValue', { value: formatNumber(prompt.lift, 2) })}
            </dd>
          </div>
        </dl>
        <Badge
          variant={labelVariant(prompt)}
          className="whitespace-nowrap"
          title={prompt.direction === null ? undefined : t(prompt.direction === 'above' ? 'experiments.above' : 'experiments.below')}
        >
          {t(LABEL_KEYS[prompt.label])}
        </Badge>
      </div>
    </li>
  );
}
