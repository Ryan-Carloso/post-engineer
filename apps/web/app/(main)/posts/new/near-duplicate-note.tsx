'use client';

import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';

import { Note } from '@/components/ui/note';
import { useI18n } from '@/lib/i18n/provider';
import type { SimilarPost } from '@/lib/post-composer/request';

export function NearDuplicateNote({ similarPost }: { similarPost: SimilarPost | null }): React.ReactElement | null {
  const { t } = useI18n();
  if (similarPost === null) return null;
  const title = similarPost.title === null || similarPost.title.trim() === ''
    ? t('composer.nearDuplicateUntitled')
    : similarPost.title;
  return (
    <Note
      size="compact"
      icon={TriangleAlert}
      testId="composer-near-duplicate"
      className="mt-4"
      message={
        <>
          {t('composer.nearDuplicateWarning', { title, percent: Math.round(similarPost.similarity * 100) })}{' '}
          <Link href={`/posts/${encodeURIComponent(similarPost.id)}`} className="font-semibold underline">
            {t('composer.nearDuplicateOpen')}
          </Link>
        </>
      }
    />
  );
}
