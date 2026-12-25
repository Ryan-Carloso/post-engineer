'use client';

import React, { Suspense } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { FormProvider } from 'react-hook-form';
import { PersonaIdentityCardSection, PersonaMemorySection } from './persona-sections';
import { PersonaPreferencesSection } from './persona-preferences-section';
import { PersonaPublishingAccountsSection } from './persona-publishing-accounts-section';
import { PersonaWhopSection } from './persona-whop-section';
import { RouteLoading } from '@/components/ui/route-loading';
import { PersonaFormSync } from './persona-form-sync';
import { PersonaSubmit, resolveEditingPersonaId } from './persona-submit';
import {
  PersonaAvatarSection,
  PersonaFeedback,
  PersonaNameField,
  PersonaPageError,
  usePersonaEditForm,
} from './persona-form-parts';
import { PageHeader } from '@/components/ui/page-header';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/lib/i18n/provider';
import { ProfileIcon } from '@/lib/ui';

export default function PersonaPage() {
  return (
    <Suspense fallback={<RouteLoading />}>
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
    return <RouteLoading />;
  }

  return (
    <FormProvider {...methods}>
      <PersonaFormSync />
      <div className="space-y-8">
        <PageHeader variant="accent" icon={<ProfileIcon />} title={t(editId ? 'personas.editTitle' : 'persona.title')} description={t(editId ? 'personas.editSubtitle' : 'persona.subtitle')} />
        <div className="space-y-5">
          <Card as="section" className="space-y-6">
            <PersonaNameField />
            <PersonaAvatarSection />
          </Card>
          <PersonaIdentityCardSection personaId={editingPersonaId} />
          <PersonaMemorySection key={`memory-${editingPersonaId ?? 'new'}`} personaId={editingPersonaId} />
          <PersonaPreferencesSection />
          <PersonaPublishingAccountsSection personaId={editingPersonaId ?? undefined} />
          <PersonaWhopSection key={editingPersonaId ?? "none"} personaId={editingPersonaId ?? undefined} />
          <PersonaSubmit editId={editId} />
          <PersonaFeedback />
        </div>
      </div>
    </FormProvider>
  );
}

