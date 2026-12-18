'use client';

import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

export function PromptSourceBadge({
  slug,
  source,
  verified,
  isPublic,
  withTestId = false,
}: {
  slug: string;
  source: 'own' | 'community';
  verified: boolean;
  isPublic: boolean;
  withTestId?: boolean;
}): React.ReactElement {
  const { t } = useI18n();
  if (source === 'community') {
    const className = cn(
      'rounded-full px-3 py-1 text-xs font-bold tracking-wider uppercase',
      verified ? 'bg-success-soft text-success ring-1 ring-success/30' : 'bg-brand/10 text-brand',
    );
    const label = t(verified ? 'userPrompts.verifiedBadge' : 'userPrompts.communityBadge');
    return (
      <span data-testid={withTestId ? `user-prompt-source-${slug}` : undefined} className={className}>
        {label}
      </span>
    );
  }
  const className = cn(
    'rounded-full px-3 py-1 text-xs font-bold ring-1',
    isPublic ? 'bg-success-soft text-success ring-success/30' : 'bg-surface text-ink-soft ring-line',
  );
  const label = t(isPublic ? 'userPrompts.badgePublic' : 'userPrompts.badgePrivate');
  return (
    <span data-testid={withTestId ? `user-prompt-visibility-${slug}` : undefined} className={className}>
      {label}
    </span>
  );
}
