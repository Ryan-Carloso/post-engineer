'use client';

import React, { Suspense } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { FormProvider } from 'react-hook-form';
import { PersonaIdentityCardSection } from './persona-identity-card-section';
import { PersonaMemorySection } from './persona-memory-section';
import { PersonaPreferencesSection } from './persona-preferences-section';
import { PersonaPublishingAccountsSection } from './persona-publishing-accounts-section';
import { PersonaPageSkeleton } from './persona-page-skeleton';
import { PersonaFormSync } from './persona-form-sync';
import { PersonaSubmit, resolveEditingPersonaId } from './persona-submit';
import {
  PersonaAvatarSection,
  PersonaFeedback,
  PersonaNameField,
  PersonaPageError,
  usePersonaEditForm,
} from './persona-form-parts';
import { PersonaPipelineTemplateField } from './persona-page-parts';
import { PageHeader } from '@/components/ui/page-header';
import { useI18n } from '@/lib/i18n/provider';
import { SparklesIcon } from '@/lib/ui';

export default function PersonaPage() {
  return (
    <Suspense fallback={<PersonaPageSkeleton />}>
      <PersonaPageContent />
    </Suspense>
  );
}

const PersonaPageContent = () => {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const editId = searchParams.get('edit');
  const editingPersonaId = resolveEditingPersonaId(pathname, editId);
  const { methods, personasQuery } = usePersonaEditForm(editingPersonaId);

  const retryFailedQueries = async (): Promise<void> => {
    if (personasQuery.isError) await personasQuery.refetch();
  };

  if (personasQuery.isError) {
    return <PersonaPageError onRetry={retryFailedQueries} isRetrying={personasQuery.isFetching} />;
  }

  if (editingPersonaId !== null && personasQuery.isPending) {
    return <PersonaPageSkeleton />;
  }

  return (
    <FormProvider {...methods}>
      <PersonaFormSync />
      <div className="space-y-8">
        <PageHeader variant="accent" icon={<SparklesIcon />} title={t(editId ? 'personas.editTitle' : 'persona.title')} description={t(editId ? 'personas.editSubtitle' : 'persona.subtitle')} />
        <div className="space-y-5">
          <section className="space-y-6 rounded-2xl border border-line bg-card p-5 shadow-sm sm:p-6">
            <PersonaNameField />
            <PersonaAvatarSection />
          </section>
          <PersonaIdentityCardSection personaId={editingPersonaId} />
          <PersonaMemorySection key={`memory-${editingPersonaId ?? 'new'}`} personaId={editingPersonaId} />
          <PersonaPreferencesSection />
          {editingPersonaId === null ? <PersonaPipelineTemplateField /> : null}
          <PersonaPublishingAccountsSection personaId={editingPersonaId ?? undefined} />
          <PersonaSubmit editId={editId} />
          <PersonaFeedback />
        </div>
      </div>
    </FormProvider>
  );
}

