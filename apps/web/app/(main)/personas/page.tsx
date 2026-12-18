'use client';

import { usePersonaListQuery } from '@/lib/api';
import { PersonasPageSkeleton } from './page-skeleton';
import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { PageHeader } from '@/components/ui/page-header';
import { useI18n } from '@/lib/i18n/provider';
import { PlusIcon, SparklesIcon } from '@/lib/ui';
import { EmptyState } from '@/components/ui/empty-state';
import { PersonasList } from './personas-sections';
import Link from 'next/link';

export default function PersonasPage() {
  const { t } = useI18n();
  const personasQuery = usePersonaListQuery();

  if (personasQuery.isError) {
    return (
      <EmptyState
        tone="error"
        titleAs="h1"
        title={t('personas.loadError')}
        description={t('personas.loadErrorHint')}
        action={(
          <button
            type="button"
            disabled={personasQuery.isFetching}
            onClick={() => void personasQuery.refetch()}
            className="inline-flex items-center justify-center rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-on-ink disabled:opacity-60"
          >
            {t('personas.tryAgain')}
          </button>
        )}
      />
    );
  }

  if (personasQuery.isPending || personasQuery.isLoading || personasQuery.data === undefined) {
    return <BoneyardSkeleton name="personas" loading fallback={<PersonasPageSkeleton />} />;
  }

  const personas = personasQuery.data ?? [];

  return (
    <BoneyardSkeleton name="personas" loading={false} fallback={<PersonasPageSkeleton />}>
      <div className="space-y-8">
        <PageHeader variant="accent" icon={<SparklesIcon />} title={t('personas.title')} description={t('personas.subtitle')} />
        {personas.length === 0 ? (
          <EmptyState
            icon={SparklesIcon}
            titleAs="h2"
            title={t('personas.emptyTitle')}
            description={t('personas.emptyHint')}
            action={(
              <Link
                href="/persona"
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-on-ink shadow-sm transition-all hover:bg-accent-hover hover:shadow-md [&_svg]:size-4"
              >
                <PlusIcon />
                {t('personas.createFirst')}
              </Link>
            )}
          />
        ) : (
          <PersonasList personas={personas} />
        )}
      </div>
    </BoneyardSkeleton>
  );
}
