'use client';

import { useI18n } from '@/lib/i18n/provider';
import { useCopyText } from '@/lib/use-copy-text';
import { DetailSection } from './detail-section';
import { CopyIcon } from '@/components/motion/copy-icon';
import { Button } from '@/components/ui/button';

export const PostIdSection = ({ postId }: { postId: string }) => {
  const { t } = useI18n();
  const { copied, copy } = useCopyText();

  return (
    <DetailSection label={t('posts.postIdLabel')}>
      <div className="mt-2 flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-xl border border-input bg-secondary px-3 py-2 font-mono text-sm text-primary">
          {postId}
        </code>
        <Button variant="ghost"
          type="button"
          onClick={() => copy(postId)}
          aria-label={t('posts.copyPostId')}
          className="shrink-0 rounded-xl border border-input bg-card px-3 py-2 text-sm font-semibold text-primary hover:bg-background"
        >
          <CopyIcon copied={copied} />
          {copied ? t('posts.copied') : t('posts.copy')}
        </Button>
      </div>
    </DetailSection>
  );
};
