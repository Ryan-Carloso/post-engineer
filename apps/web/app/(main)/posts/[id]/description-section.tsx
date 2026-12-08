'use client';

import { useI18n } from '@/lib/i18n/provider';
import { SECTION_LABEL_CLASS } from '@/lib/ui';
import { cn } from '@/lib/utils';

export const DescriptionSection = ({ description }: { description: string | null }) => {
  const { t } = useI18n();
  const text = description?.trim() ? description : null;
  return (
    <section aria-label={t('posts.descriptionLabel')} className="mt-6">
      <div className="flex items-baseline justify-between gap-3">
        <p className={cn(SECTION_LABEL_CLASS, 'tracking-wide')}>{t('posts.descriptionLabel')}</p>
        {text !== null && (
          <p className="text-xs text-muted-foreground">{t('posts.descriptionCount', { count: text.length })}</p>
        )}
      </div>
      <p className="mt-2 rounded-xl bg-secondary px-3.5 py-2.5 text-sm leading-relaxed wrap-break-word whitespace-pre-wrap text-primary">
        {text ?? t('posts.descriptionNone')}
      </p>
    </section>
  );
};
