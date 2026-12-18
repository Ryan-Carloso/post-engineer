'use client';

import { useI18n } from '@/lib/i18n/provider';
import { DetailSection } from './detail-section';

export const DescriptionSection = ({ description }: { description: string | null }) => {
  const { t } = useI18n();
  const text = description?.trim() ? description : null;

  return (
    <DetailSection label={t('posts.descriptionLabel')}>
      <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap break-words text-primary">
        {text ?? t('posts.descriptionNone')}
      </p>
    </DetailSection>
  );
};
