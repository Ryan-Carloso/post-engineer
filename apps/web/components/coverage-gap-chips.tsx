'use client';

import { PROVIDER_LABEL_KEYS, ProviderIcon } from '@/components/provider-icon';
import { useI18n } from '@/lib/i18n/provider';
import type { CoverageGap } from '@/lib/coverage-warning';

export function CoverageGapChips({
  gaps,
  notPostedLabel,
  noBoardLabel,
}: {
  gaps: readonly CoverageGap[];
  notPostedLabel?: string;
  noBoardLabel: string;
}) {
  const { t } = useI18n();
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5">
      {gaps.map((gap) => (
        <li
          key={gap.provider}
          data-testid={`coverage-gap-${gap.provider}`}
          className="inline-flex items-center gap-1.5 rounded-full bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning ring-1 ring-warning/30 [&_svg]:size-3.5"
        >
          <ProviderIcon provider={gap.provider} />
          {t(PROVIDER_LABEL_KEYS[gap.provider])}
          {notPostedLabel !== undefined && (
            <span className="rounded-full bg-warning/15 px-1.5 py-0.5 font-medium">{notPostedLabel}</span>
          )}
          {gap.reason === 'no-board' && (
            <span className="rounded-full bg-warning/15 px-1.5 py-0.5 font-medium">{noBoardLabel}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
