'use client';

import { PageHeader } from '@/components/ui/page-header';
import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { useI18n } from '@/lib/i18n/provider';
import { BackToPosts } from '@/components/ui/back-to-posts';
import { ScriptsList } from './scripts-list';
import { ScriptsSkeleton } from './scripts-skeleton';

export default function ScriptsPage() {
  const { t } = useI18n();

  return (
    <BoneyardSkeleton name="posts-scripts" loading={false} fallback={<ScriptsSkeleton />}>
      <div className="mx-auto max-w-3xl pb-24 md:pb-0">
        <PageHeader
          title={t('scripts.title')}
          description={t('scripts.subtitle')}
          actions={<BackToPosts label={t('scripts.back')} testId="scripts-back" />}
          className="mb-6"
        />
        <ScriptsList />
      </div>
    </BoneyardSkeleton>
  );
}
