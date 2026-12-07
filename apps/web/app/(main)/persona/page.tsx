'use client';

import React, { Suspense, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { FormProvider } from 'react-hook-form';
import { useI18n } from '@/lib/i18n/provider';
import { PersonaIdentityCardSection } from './persona-identity-card-section';
import { PersonaBibleSection } from './persona-bible-section';
import { PersonaMemorySection } from './persona-memory-section';
import { PersonaPipelineEditor } from './pipeline/persona-pipeline-editor';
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
import { SparklesIcon } from '@/lib/ui';

const TAB_LABEL_KEYS = {
  overview: 'personaPipeline.tabOverview',
  bible: 'personaPipeline.tabBible',
  pipeline: 'personaPipeline.tabPipeline',
} as const;

export default function PersonaPage() {
  return (
    <Suspense fallback={<PersonaPageSkeleton />}>
      <PersonaPageContent />
    </Suspense>
  );
}

const PersonaPageContent = () => {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const editId = searchParams.get('edit');
  const editingPersonaId = resolveEditingPersonaId(pathname, editId);
  const { methods, personasQuery } = usePersonaEditForm(editingPersonaId);

  const [section, setSection] = useState<'overview' | 'bible' | 'pipeline'>('overview');
  const { t } = useI18n();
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
        <PersonaHeader editing={Boolean(editId)} />
        <div role="tablist" className="flex gap-6 border-b border-line">
          {(['overview', 'bible', 'pipeline'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={section === tab}
              data-testid={`persona-tab-${tab}`}
              onClick={() => setSection(tab)}
              className={section === tab ? 'border-b-2 border-rose-500 pb-2 text-sm font-semibold text-ink' : 'pb-2 text-sm text-muted-text'}
            >
              {t(TAB_LABEL_KEYS[tab])}
            </button>
          ))}
        </div>
        {section === 'bible' ? <PersonaBibleSection key={editingPersonaId ?? 'new'} personaId={editingPersonaId} /> : null}
        {section === 'pipeline' ? <PersonaPipelineEditor personaId={editingPersonaId} /> : null}
        {section === 'overview' ? <div className="space-y-5">
          <section className="space-y-6 rounded-2xl border border-line bg-card p-5 shadow-sm sm:p-6">
            <PersonaNameField />
            <PersonaAvatarSection />
          </section>
          <PersonaIdentityCardSection personaId={editingPersonaId} />
          <PersonaMemorySection key={`memory-${editingPersonaId ?? 'new'}`} personaId={editingPersonaId} />
          <PersonaPreferencesSection />
          <PersonaPublishingAccountsSection personaId={editingPersonaId ?? undefined} />
          <PersonaSubmit editId={editId} />
          <PersonaFeedback />
        </div> : null}
      </div>
    </FormProvider>
  );
}

const PersonaHeader = ({ editing }: { editing: boolean }) => {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-on-ink">
        <SparklesIcon />
      </span>
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-ink">
          {t(editing ? 'personas.editTitle' : 'persona.title')}
        </h1>
        <p className="text-sm text-muted-text">{t(editing ? 'personas.editSubtitle' : 'persona.subtitle')}</p>
      </div>
    </div>
  );
};
