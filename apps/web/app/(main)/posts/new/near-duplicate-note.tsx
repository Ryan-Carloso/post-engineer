'use client';

import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';

import { useI18n } from '@/lib/i18n/provider';
import type { SimilarPost } from '@/lib/post-composer/request';

export function NearDuplicateNote({ similarPost }: { similarPost: SimilarPost | null }): React.ReactElement | null {
  const { t } = useI18n();
  if (similarPost === null) return null;
  const title = similarPost.title === null || similarPost.title.trim() === ''
    ? t('composer.nearDuplicateUntitled')
    : similarPost.title;
  return (
    <div
      role="status"
      data-testid="composer-near-duplicate"
      className="mt-4 flex items-start gap-2 rounded-xl border border-warning/30 bg-warning-soft p-3 text-xs leading-5 text-warning"
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p className="min-w-0">
        {t('composer.nearDuplicateWarning', { title, percent: Math.round(similarPost.similarity * 100) })}{' '}
        <Link href={`/posts/${encodeURIComponent(similarPost.id)}`} className="font-semibold underline">
          {t('composer.nearDuplicateOpen')}
        </Link>
      </p>
    </div>
  );
}
