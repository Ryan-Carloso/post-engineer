'use client';

import React, { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { useSelectedLayoutSegment } from 'next/navigation';
import { FormProvider } from 'react-hook-form';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { usePersonaStore } from '@/lib/store';
import { PERSONA_KIT_STEPS, isPersonaKitStep, type PersonaKitStep } from '@/lib/persona-kit';
import PersonaAvatar from '@/components/persona-avatar';
import { Card } from '@/components/ui/card';
import { PersonaFormSync } from '../../persona/persona-form-sync';
import { PersonaPageSkeleton } from '../../persona/persona-page-skeleton';
import { PersonaBibleSection, PersonaIdentityCardSection, PersonaMemorySection } from '../../persona/persona-sections';
import { PersonaPreferencesSection } from '../../persona/persona-preferences-section';
import { PersonaPublishingAccountsSection } from '../../persona/persona-publishing-accounts-section';
import { PersonaPipelineEditor } from '../../persona/pipeline/persona-pipeline-editor';
import { PersonaSubmit } from '../../persona/persona-submit';
import {
  PersonaAvatarSection,
  PersonaFeedback,
  PersonaNameField,
  PersonaPageError,
  usePersonaEditForm,
} from '../../persona/persona-form-parts';
import { MetricsDashboard } from '../../metrics/metrics-dashboard';
import { ScriptsList } from '../../posts/scripts/scripts-list';

function kitSectionId(step: PersonaKitStep): string {
  return `persona-kit-${step}`;
}

export function PersonaKit({ personaId, children }: { personaId: string; children?: ReactNode }) {
  const segment = useSelectedLayoutSegment();
  const { methods, personasQuery, editingPersona } = usePersonaEditForm(personaId);
  const loaded = Boolean(editingPersona);
  const { t } = useI18n();

  useEffect(() => {
    if (!loaded || !isPersonaKitStep(segment) || segment === PERSONA_KIT_STEPS[0]) return;
    document.getElementById(kitSectionId(segment))?.scrollIntoView?.();
  }, [loaded, segment]);

  if (segment !== null && !isPersonaKitStep(segment)) return <>{children}</>;
  if (personasQuery.isError) {
    return <PersonaPageError onRetry={async () => { await personasQuery.refetch(); }} isRetrying={personasQuery.isFetching} />;
  }
  if (personasQuery.isPending) return <PersonaPageSkeleton />;
  if (!editingPersona) {
    return (
      <div className="py-16 text-center">
        <p role="alert" data-testid="persona-kit-not-found" className="text-sm text-muted-text">
          {t('personaKit.notFound')}
        </p>
        <Link
          href="/personas"
          className="mt-4 inline-flex rounded-lg border px-4 py-2 text-sm font-medium hover:bg-accent"
        >
          {t('personaKit.back')}
        </Link>
      </div>
    );
  }

  return (
    <FormProvider {...methods}>
      <PersonaFormSync />
      <div className="fixed inset-0 z-45 overflow-y-auto bg-surface" data-testid="persona-kit">
        <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-line bg-surface/95 px-4 py-2.5 backdrop-blur sm:px-6">
          <Link href="/personas" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-text hover:text-ink">
            <span aria-hidden="true">←</span>
            {t('personaKit.back')}
          </Link>
          <PersonaAvatar name={editingPersona.name} avatarUrl={editingPersona.avatarUrl} photoUrl={editingPersona.photoUrl} size={40} />
          <h1 className="min-w-0 truncate text-base font-semibold tracking-tight text-ink" data-testid="persona-kit-name">
            {editingPersona.name}
          </h1>
        </header>
        <div className="space-y-10 px-4 pt-4 pb-24 sm:px-6 lg:px-10">
          <PersonaKitSection step="pipeline" titleKey="personaKit.stepPipeline">
            <PersonaPipelineEditor personaId={personaId} />
          </PersonaKitSection>
          <PersonaKitSection step="identidade" titleKey="personaKit.stepIdentidade">
            <Card as="section" className="space-y-6">
              <PersonaNameField />
              <PersonaAvatarSection />
            </Card>
            <PersonaIdentityCardSection personaId={personaId} />
            <PersonaMemorySection key={`memory-${personaId}`} personaId={personaId} />
            <PersonaPreferencesSection />
          </PersonaKitSection>
          <PersonaKitSection step="personalidade" titleKey="personaKit.stepPersonalidade">
            <PersonaBibleSection key={personaId} personaId={personaId} />
          </PersonaKitSection>
          <PersonaKitSection step="contas" titleKey="personaKit.stepContas">
            <PersonaPublishingAccountsSection personaId={personaId} />
            <PersonaKitSave personaId={personaId} />
          </PersonaKitSection>
          <PersonaKitSection step="roteiros" titleKey="personaKit.stepRoteiros">
            <PersonaKitRoteiros key={personaId} personaId={personaId} />
          </PersonaKitSection>
          <PersonaKitSection step="resultados" titleKey="personaKit.stepResultados">
            <MetricsDashboard key={personaId} personaId={personaId} />
          </PersonaKitSection>
          {children}
        </div>
      </div>
    </FormProvider>
  );
}

function PersonaKitSection({ step, titleKey, children }: { step: PersonaKitStep; titleKey: TranslationKey; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <section id={kitSectionId(step)} data-testid={kitSectionId(step)} aria-label={t(titleKey)} className="scroll-mt-20 space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-ink">{t(titleKey)}</h2>
      {children}
    </section>
  );
}

function PersonaKitSave({ personaId }: { personaId: string }) {
  const { t } = useI18n();
  const result = usePersonaStore((s) => s.result);

  return (
    <div className="space-y-4">
      <PersonaSubmit editId={personaId} onSaved={() => undefined} />
      {result?.success ? (
        <p role="status" data-testid="persona-kit-saved" className="text-center text-sm font-medium text-success">
          {t('personaKit.saved')}
        </p>
      ) : (
        <PersonaFeedback />
      )}
    </div>
  );
}

function PersonaKitRoteiros({ personaId }: { personaId: string }) {
  const { t } = useI18n();
  return (
    <section className="space-y-4">
      <div className="flex justify-end">
        <Link href="/recipes" className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline-offset-2 hover:underline">
          {t('personaKit.openPrompts')}
        </Link>
      </div>
      <ScriptsList personaId={personaId} />
    </section>
  );
}
