'use client';

import { useI18n } from '@/lib/i18n/provider';
import type { PostPromptFacts } from '@/lib/slot-detail';
import { PropertyRow } from '@/components/ui/detail-page';

function promptLabel(prompt: PostPromptFacts): string {
  if (prompt.version !== null) return `${prompt.title}, v${prompt.version}`;
  if (prompt.hash !== null) return `${prompt.title}, #${prompt.hash.slice(0, 8)}`;
  return prompt.title;
}

export const PromptSection = ({ prompt }: { prompt: PostPromptFacts | null }) => {
  const { t } = useI18n();
  if (prompt === null) return null;
  return (
    <PropertyRow label={t('posts.promptLabel')}>
      <span data-testid="post-prompt">{promptLabel(prompt)}</span>
    </PropertyRow>
  );
};
