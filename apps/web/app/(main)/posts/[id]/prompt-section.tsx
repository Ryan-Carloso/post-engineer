'use client';

import { useI18n } from '@/lib/i18n/provider';
import type { PostPromptFacts } from '@/lib/slot-detail';
import { SectionLabel } from '@/components/ui/section-label';

export const PromptSection = ({ prompt }: { prompt: PostPromptFacts | null }) => {
  const { t } = useI18n();
  if (prompt === null) return null;
  return (
    <section aria-label={t('postPrompt.label')} className="mt-6">
      <SectionLabel>{t('postPrompt.label')}</SectionLabel>
      <p className="mt-1 text-sm font-semibold text-primary" data-testid="post-prompt">
        {`${prompt.title} · v${prompt.version}`}
      </p>
    </section>
  );
};
