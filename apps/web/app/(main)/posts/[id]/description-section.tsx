'use client';

import { useI18n } from '@/lib/i18n/provider';
import { SectionLabel } from '@/components/ui/section-label';

export const DescriptionSection = ({ description }: { description: string | null }) => {
  const { t } = useI18n();
  const text = description?.trim() ? description : null;

  return (
    <section aria-label={t('posts.descriptionLabel')} className="mt-6">
      <SectionLabel>{t('posts.descriptionLabel')}</SectionLabel>
      <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap break-words text-primary">
        {text ?? t('posts.descriptionNone')}
      </p>
    </section>
  );
};
