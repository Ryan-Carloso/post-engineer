'use client';

import React, { Suspense } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { FormProvider } from 'react-hook-form';
import { useI18n } from '@/lib/i18n/provider';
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
import { SparklesIcon } from '@/lib/ui';
import { SelectField } from '@/components/ui/select';
import { usePersonaStore } from '@/lib/store';
import {
  PIPELINE_TEMPLATE_SLUGS,
  type PipelineTemplateSlug,
} from '@/lib/contracts/persona-pipeline-templates';
import type { TranslationKey } from '@/lib/i18n';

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

const TEMPLATE_NAME_KEYS: Record<PipelineTemplateSlug, TranslationKey> = {
  default: 'personaPipeline.templateNameDefault',
  auto: 'personaPipeline.templateNameAuto',
  'review-first': 'personaPipeline.templateNameReviewFirst',
};

const TEMPLATE_DESC_KEYS: Record<PipelineTemplateSlug, TranslationKey> = {
  default: 'personaPipeline.templateDescDefault',
  auto: 'personaPipeline.templateDescAuto',
  'review-first': 'personaPipeline.templateDescReviewFirst',
};

const PersonaPipelineTemplateField = () => {
  const { t } = useI18n();
  const pipelineTemplate = usePersonaStore((s) => s.pipelineTemplate);
  const setPipelineTemplate = usePersonaStore((s) => s.setPipelineTemplate);
  return (
    <section className="space-y-4 rounded-2xl border border-line bg-card p-5 shadow-sm sm:p-6">
      <div>
        <label htmlFor="persona-pipeline-template" className="text-md block font-medium text-ink">
          {t('personaPipeline.templateLabel')}
        </label>
        <p className="mt-1 text-xs leading-5 text-muted-text">{t('personaPipeline.templateHint')}</p>
      </div>
      <div data-error-field="pipelineTemplate">
        <SelectField
          id="persona-pipeline-template"
          data-testid="persona-pipeline-template"
          aria-label={t('personaPipeline.templateLabel')}
          value={pipelineTemplate}
          onValueChange={(value) => {
            const slug = PIPELINE_TEMPLATE_SLUGS.find((candidate) => candidate === value);
            if (slug !== undefined) setPipelineTemplate(slug);
          }}
          options={PIPELINE_TEMPLATE_SLUGS.map((slug) => ({
            value: slug,
            label: `${t(TEMPLATE_NAME_KEYS[slug])} — ${t(TEMPLATE_DESC_KEYS[slug])}`,
          }))}
        />
      </div>
    </section>
  );
};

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
