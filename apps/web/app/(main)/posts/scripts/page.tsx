'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { useI18n } from '@/lib/i18n/provider';
import { ScriptsList } from './scripts-list';
import { ScriptsSkeleton } from './scripts-skeleton';

function BackToPosts({ label }: { label: string }) {
  return (
    <Button asChild variant="outline" className="bg-card text-primary hover:bg-sunken hover:text-primary">
      <Link href="/posts" data-testid="scripts-back">
        <ArrowLeft className="size-4" aria-hidden />
        {label}
      </Link>
    </Button>
  );
}

export default function ScriptsPage() {
  const { t } = useI18n();

  return (
    <BoneyardSkeleton name="posts-scripts" loading={false} fallback={<ScriptsSkeleton />}>
      <div className="mx-auto max-w-3xl pb-24 md:pb-0">
        <PageHeader
          title={t('scripts.title')}
          description={t('scripts.subtitle')}
          actions={<BackToPosts label={t('scripts.back')} />}
          className="mb-6"
        />
        <ScriptsList />
      </div>
    </BoneyardSkeleton>
  );
}
