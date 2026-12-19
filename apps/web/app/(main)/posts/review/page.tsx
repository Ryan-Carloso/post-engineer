'use client';

import { PageHeader } from '@/components/ui/page-header';
import { useI18n } from '@/lib/i18n/provider';
import { usePostJoins } from '../post-joins';
import { ReviewDeck } from './review-deck';
import { GateInbox } from './gate-inbox';

export default function ReviewPage() {
  const { t } = useI18n();
  const joins = usePostJoins();
  return (
    <div className="mx-auto max-w-6xl pb-24 md:pb-0">
      <PageHeader title={t('posts.reviewTitle')} description={t('posts.reviewSubtitle')} className="mb-6" />
      <ReviewDeck joins={joins} />
      <GateInbox personaNameById={joins.personaNameById} personaFallback={t('posts.personaFallback')} />
    </div>
  );
}
