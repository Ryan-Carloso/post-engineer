'use client';

import { useI18n } from '@/lib/i18n/provider';
import type { PostPromptFacts } from '@/lib/slot-detail';
import { DetailSection } from './detail-section';

export const PromptSection = ({ prompt }: { prompt: PostPromptFacts | null }) => {
  const { t } = useI18n();
  if (prompt === null) return null;
  return (
    <DetailSection label={t('postPrompt.label')}>
      <p className="mt-1 text-sm font-semibold text-primary" data-testid="post-prompt">
        {prompt.version === null
          ? (prompt.hash === null ? prompt.title : `${prompt.title} · #${prompt.hash.slice(0, 8)}`)
          : `${prompt.title} · v${prompt.version}`}
      </p>
    </DetailSection>
  );
};
