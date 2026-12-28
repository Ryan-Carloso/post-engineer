'use client';

import { TriangleAlert } from 'lucide-react';
import { CoverageGapChips } from '@/components/coverage-gap-chips';
import { PROVIDER_LABEL_KEYS } from '@/components/provider-icon';
import { useI18n } from '@/lib/i18n/provider';
import { usePersonaCoverageQuery } from '@/lib/persona-coverage-query';

export function PersonaCoverageWarning({ personaId }: { personaId: string }) {
  const { t } = useI18n();
  const coverageQuery = usePersonaCoverageQuery(personaId);
  const coverage = coverageQuery.data?.success ? coverageQuery.data : null;
  if (coverage === null || coverage.gaps.length === 0) return null;
  const names = coverage.gaps.map((gap) => t(PROVIDER_LABEL_KEYS[gap.provider])).join(', ');
  return (
    <div
      role="status"
      data-testid="persona-coverage-warning"
      className="rounded-2xl bg-warning-soft px-4 py-3 ring-1 ring-warning/30"
    >
      <p className="flex items-center gap-2 text-sm font-semibold text-warning">
        <TriangleAlert aria-hidden className="size-4 shrink-0" />
        {t('personaKit.coverageTitle')}
      </p>
      <p className="mt-1 text-sm text-ink-soft">{t('personaKit.coverageIdle', { networks: names })}</p>
      <CoverageGapChips gaps={coverage.gaps} noBoardLabel={t('personaKit.coverageNoBoard')} />
    </div>
  );
}
