'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';

export const DetailNotFound = ({
  message,
  detail,
  onRetry,
}: {
  message?: string;
  detail?: string;
  onRetry?: () => void;
}) => {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-3xl py-16 text-center">
      <p className="text-sm font-semibold text-primary">{message ?? t('posts.notFound')}</p>
      {detail !== undefined && detail !== '' && (
        <code className="mx-auto mt-3 block max-w-xl font-mono text-xs leading-relaxed wrap-break-word whitespace-pre-wrap text-muted-foreground">
          {detail}
        </code>
      )}
      <div className="mt-4 flex items-center justify-center gap-3">
        <Button asChild size="sm">
          <Link href="/posts">{t('posts.back')}</Link>
        </Button>
        {onRetry !== undefined && (
          <Button type="button" size="sm" variant="outline" onClick={onRetry}>
            {t('posts.detailRetry')}
          </Button>
        )}
      </div>
    </div>
  );
};
