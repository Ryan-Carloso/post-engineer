'use client';

import { TriangleAlert } from 'lucide-react';
import { CoverageGapChips } from '@/components/coverage-gap-chips';
import { useI18n } from '@/lib/i18n/provider';
import { postCoverageGaps } from '@/lib/coverage-warning';
import { usePersonaCoverageQuery } from '@/lib/persona-coverage-query';
import type { ComposerMediaKind } from '@/lib/post-composer/compose';

export function PostCoverageWarning({
  personaId,
  postProviders,
  mediaKind,
  postAt,
  status,
}: {
  personaId: string | null;
  postProviders: readonly string[];
  mediaKind: ComposerMediaKind | null;
  postAt: string;
  status?: string;
}) {
  const { t } = useI18n();
  const coverageQuery = usePersonaCoverageQuery(personaId, postAt);
  if (personaId === null || mediaKind === null || status === 'failed' || status === 'expired') return null;
  const coverage = coverageQuery.data?.success ? coverageQuery.data : null;
  if (coverage === null) return null;
  const gaps = postCoverageGaps({
    boundProviders: coverage.boundProviders,
    postProviders: [...postProviders, ...coverage.providersAtSameTime],
    mediaKind,
    pinterestHasBoard: coverage.pinterestHasBoard,
  });
  if (gaps.length === 0) return null;
  return (
    <div
      role="status"
      data-testid="post-coverage-warning"
      className="mt-4 rounded-2xl bg-warning-soft px-4 py-3 ring-1 ring-warning/30"
    >
      <p className="flex items-center gap-2 text-sm font-semibold text-warning">
        <TriangleAlert aria-hidden className="size-4 shrink-0" />
        {t('posts.coverageTitle')}
      </p>
      <p className="mt-1 text-sm text-ink-soft">{t('posts.coverageHint')}</p>
      <CoverageGapChips
        gaps={gaps}
        notPostedLabel={t('posts.coverageNotPosted')}
        noBoardLabel={t('posts.coverageNoBoard')}
      />
    </div>
  );
}
