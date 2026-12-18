'use client';

import { useI18n } from '@/lib/i18n/provider';
import { useCopyText } from '@/lib/use-copy-text';
import { SectionLabel } from '@/components/ui/section-label';

export const PostIdSection = ({ postId }: { postId: string }) => {
  const { t } = useI18n();
  const { copied, copy } = useCopyText();

  return (
    <section aria-label={t('posts.postIdLabel')} className="mt-6">
      <SectionLabel>{t('posts.postIdLabel')}</SectionLabel>
      <div className="mt-2 flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-xl border border-input bg-secondary px-3 py-2 font-mono text-sm text-primary">
          {postId}
        </code>
        <button
          type="button"
          onClick={() => copy(postId)}
          aria-label={t('posts.copyPostId')}
          className="shrink-0 rounded-xl border border-input bg-card px-3 py-2 text-sm font-semibold text-primary hover:bg-background"
        >
          {copied ? t('posts.copied') : t('posts.copy')}
        </button>
      </div>
    </section>
  );
};
