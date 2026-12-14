'use client';

import { PageHeader } from '@/components/ui/page-header';
import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { useI18n } from '@/lib/i18n/provider';
import { usePostJoins } from '../post-joins';
import { ReviewDeck } from './review-deck';
import { ReviewSkeleton } from './review-skeleton';
import { GateInbox } from './gate-inbox';

export default function ReviewPage() {
  const { t } = useI18n();
  const joins = usePostJoins();
  return (
    <BoneyardSkeleton name="posts-review" loading={false} fallback={<ReviewSkeleton />}>
      <div className="mx-auto max-w-6xl pb-24 md:pb-0">
        <PageHeader title={t('posts.reviewTitle')} description={t('posts.reviewSubtitle')} className="mb-6" />
        <ReviewDeck joins={joins} />
        <div className="mx-auto w-full max-w-2xl">
          <GateInbox personaNameById={joins.personaNameById} personaFallback={t('posts.personaFallback')} />
        </div>
      </div>
    </BoneyardSkeleton>
  );
}
