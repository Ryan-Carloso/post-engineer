'use client';

import { Suspense } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useI18n } from '@/lib/i18n/provider';
import { SpinnerIcon } from '@/lib/ui';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ExperimentsView } from './experiments-view';
import { MetricsPerformance } from './metrics-performance';

export function MetricsDashboard({ personaId }: { personaId: string }): React.ReactElement {
  return (
    <Suspense fallback={<div className="flex items-center justify-center py-20 text-muted-text"><SpinnerIcon /></div>}>
      <MetricsDashboardContent personaId={personaId} />
    </Suspense>
  );
}

type MetricsMode = 'performance' | 'experiments';

const METRICS_MODE_PARAM = 'view';

function MetricsDashboardContent({ personaId }: { personaId: string }): React.ReactElement {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const mode: MetricsMode = searchParams.get(METRICS_MODE_PARAM) === 'experiments' ? 'experiments' : 'performance';
  const changeMode = (next: string): void => {
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'experiments') params.set(METRICS_MODE_PARAM, 'experiments');
    else params.delete(METRICS_MODE_PARAM);
    const nextQuery = params.toString();
    router.replace(nextQuery === '' ? pathname : `${pathname}?${nextQuery}`, { scroll: false });
  };

  return (
    <div className="flex w-full flex-col gap-5 lg:gap-6" data-testid="persona-metrics">
      <Tabs value={mode} onValueChange={changeMode}>
        <TabsList>
          <TabsTrigger value="performance">{t('metrics.tabPerformance')}</TabsTrigger>
          <TabsTrigger value="experiments">{t('metrics.tabExperiments')}</TabsTrigger>
        </TabsList>
      </Tabs>

      {mode === 'experiments' ? <ExperimentsView personaId={personaId} /> : <MetricsPerformance personaId={personaId} />}
    </div>
  );
}
