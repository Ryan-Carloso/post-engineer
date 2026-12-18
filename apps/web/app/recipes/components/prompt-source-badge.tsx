'use client';

import { useI18n } from '@/lib/i18n/provider';
import { Badge } from '@/components/ui/badge';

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
    const label = t(verified ? 'userPrompts.verifiedBadge' : 'userPrompts.communityBadge');
    return (
      <Badge variant={verified ? 'success' : 'brand'} data-testid={withTestId ? `user-prompt-source-${slug}` : undefined}>
        {label}
      </Badge>
    );
  }
  const label = t(isPublic ? 'userPrompts.badgePublic' : 'userPrompts.badgePrivate');
  return (
    <Badge variant={isPublic ? 'success' : 'muted'} data-testid={withTestId ? `user-prompt-visibility-${slug}` : undefined}>
      {label}
    </Badge>
  );
}
