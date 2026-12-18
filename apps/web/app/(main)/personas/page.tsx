'use client';

import { usePersonaListQuery } from '@/lib/api';
import { PersonasPageSkeleton } from './page-skeleton';
import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { PageHeader } from '@/components/ui/page-header';
import { useI18n } from '@/lib/i18n/provider';
import { SparklesIcon } from '@/lib/ui';
import {
  PersonasEmptyState,
  PersonasList,
  PersonasPageError,
} from './personas-sections';

export default function PersonasPage() {
  const { t } = useI18n();
  const personasQuery = usePersonaListQuery();

  if (personasQuery.isError) {
    return <PersonasPageError personasQuery={personasQuery} />;
  }

  if (personasQuery.isPending || personasQuery.isLoading || personasQuery.data === undefined) {
    return <BoneyardSkeleton name="personas" loading fallback={<PersonasPageSkeleton />} />;
  }

  const personas = personasQuery.data ?? [];

  return (
    <BoneyardSkeleton name="personas" loading={false} fallback={<PersonasPageSkeleton />}>
      <div className="space-y-8">
        <PageHeader variant="accent" icon={<SparklesIcon />} title={t('personas.title')} description={t('personas.subtitle')} />
        {personas.length === 0 ? <PersonasEmptyState /> : <PersonasList personas={personas} />}
      </div>
    </BoneyardSkeleton>
  );
}
