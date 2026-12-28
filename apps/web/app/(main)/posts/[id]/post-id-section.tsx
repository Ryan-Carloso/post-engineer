'use client';

import { useI18n } from '@/lib/i18n/provider';
import { useCopyText } from '@/lib/use-copy-text';
import { CopyIcon } from '@/components/motion/copy-icon';
import { Button } from '@/components/ui/button';

export const PostIdSection = ({ postId }: { postId: string }) => {
  const { t } = useI18n();
  const { copied, copy } = useCopyText();

  return (
    <div role="group" aria-label={t('posts.postIdLabel')} className="mt-2">
      <p className="text-xs text-muted-text">{t('posts.postIdLabel')}</p>
      <div className="mt-1.5 flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md bg-sunken px-2.5 py-1.5 font-mono text-xs text-ink-soft">
          {postId}
        </code>
        <Button
          variant="outline"
          type="button"
          onClick={() => copy(postId)}
          aria-label={t('posts.copyPostId')}
          className="h-8 min-h-0 shrink-0 px-2.5 text-xs"
        >
          <CopyIcon copied={copied} />
          {copied ? t('posts.copied') : t('posts.copy')}
        </Button>
      </div>
    </div>
  );
};
