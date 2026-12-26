'use client';

import React, { Suspense } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { FormProvider } from 'react-hook-form';
import { PersonaAiLabelField } from './persona-ai-label-field';
import { PersonaPublishingAccountsSection } from './persona-publishing-accounts-section';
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
      <div className="mx-auto max-w-3xl space-y-5">
        <PageHeader title={t(editId ? 'personas.editTitle' : 'persona.title')} />
        <div className="space-y-5">
          <Card as="section" className="space-y-6">
            <PersonaNameField />
            <PersonaAvatarSection />
            <PersonaAiLabelField />
          </Card>
          <PersonaPublishingAccountsSection personaId={editingPersonaId ?? undefined} />
          <PersonaSubmit editId={editId} />
          <PersonaFeedback />
        </div>
      </div>
    </FormProvider>
  );
}

