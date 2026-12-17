'use client';

import { usePersonaListQuery } from '@/lib/api';
import { PersonasPageSkeleton } from './page-skeleton';
import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import {
  PersonasEmptyState,
  PersonasHeader,
  PersonasList,
  PersonasPageError,
} from './personas-sections';

export default function PersonasPage() {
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
        <PersonasHeader />
        {personas.length === 0 ? <PersonasEmptyState /> : <PersonasList personas={personas} />}
      </div>
    </BoneyardSkeleton>
  );
}
