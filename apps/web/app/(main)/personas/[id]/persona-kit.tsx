'use client';

import React, { type ReactNode } from 'react';
import Link from 'next/link';
import { useSelectedLayoutSegment } from 'next/navigation';
import { FormProvider, useFormContext } from 'react-hook-form';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { usePersonaStore } from '@/lib/store';
import { isPersonaKitStep, personaKitHref, type PersonaKitStep } from '@/lib/persona-kit';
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

const KIT_CARDS: readonly { step: PersonaKitStep; titleKey: TranslationKey; descriptionKey: TranslationKey }[] = [
  { step: 'pipeline', titleKey: 'personaKit.stepPipeline', descriptionKey: 'personaKit.descPipeline' },
  { step: 'contas', titleKey: 'personaKit.stepContas', descriptionKey: 'personaKit.descContas' },
  { step: 'resultados', titleKey: 'personaKit.stepResultados', descriptionKey: 'personaKit.descResultados' },
  { step: 'identidade', titleKey: 'personaKit.stepIdentidade', descriptionKey: 'personaKit.descIdentidade' },
  { step: 'personalidade', titleKey: 'personaKit.stepPersonalidade', descriptionKey: 'personaKit.descPersonalidade' },
  { step: 'roteiros', titleKey: 'personaKit.stepRoteiros', descriptionKey: 'personaKit.descRoteiros' },
];

export function PersonaKit({ personaId, children }: { personaId: string; children?: ReactNode }) {
  const segment = useSelectedLayoutSegment();
  const { methods, personasQuery, editingPersona } = usePersonaEditForm(personaId);
  const { t } = useI18n();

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

  const step = isPersonaKitStep(segment) ? segment : null;
  const area = KIT_CARDS.find((card) => card.step === step);

  return (
    <FormProvider {...methods}>
      <PersonaFormSync />
      <div className="fixed inset-0 z-45 overflow-y-auto bg-surface" data-testid="persona-kit">
        <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-line bg-surface/95 px-4 py-2.5 backdrop-blur sm:px-6">
          <Link
            href={step === null ? '/personas' : personaKitHref(personaId)}
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-text hover:text-ink"
          >
            <span aria-hidden="true">←</span>
            {step === null ? t('personaKit.back') : editingPersona.name}
          </Link>
          {step === null ? (
            <PersonaAvatar name={editingPersona.name} avatarUrl={editingPersona.avatarUrl} photoUrl={editingPersona.photoUrl} size={40} />
          ) : null}
          <h1 className="min-w-0 truncate text-base font-semibold tracking-tight text-ink" data-testid="persona-kit-name">
            {area === undefined ? editingPersona.name : t(area.titleKey)}
          </h1>
        </header>
        <div className="space-y-5 px-4 pt-4 pb-24 sm:px-6 lg:px-10">
          {step === null ? <PersonaKitCards personaId={personaId} /> : null}
          {step === null ? null : <PersonaKitArea personaId={personaId} step={step} />}
          {children}
        </div>
      </div>
    </FormProvider>
  );
}

function PersonaKitArea({ personaId, step }: { personaId: string; step: PersonaKitStep }) {
  if (step === 'pipeline') return <PersonaPipelineEditor personaId={personaId} />;
  if (step === 'personalidade') return <PersonaBibleSection key={personaId} personaId={personaId} />;
  if (step === 'roteiros') return <PersonaKitRoteiros key={personaId} personaId={personaId} />;
  if (step === 'resultados') return <MetricsDashboard key={personaId} personaId={personaId} />;
  return (
    <>
      <div hidden={step !== 'identidade'} className="space-y-5">
        <Card as="section" className="space-y-6">
          <PersonaNameField />
          <PersonaAvatarSection />
        </Card>
        <PersonaIdentityCardSection personaId={personaId} />
        <PersonaMemorySection key={`memory-${personaId}`} personaId={personaId} />
        <PersonaPreferencesSection />
      </div>
      <div hidden={step !== 'contas'}>
        <PersonaPublishingAccountsSection personaId={personaId} />
      </div>
      <PersonaKitSave personaId={personaId} step={step} />
    </>
  );
}

function PersonaKitCards({ personaId }: { personaId: string }) {
  const { t } = useI18n();
  return (
    <ul className="mx-auto grid max-w-4xl gap-3 pt-4 sm:grid-cols-2 lg:grid-cols-3">
      {KIT_CARDS.map((card) => (
        <li key={card.step}>
          <Link
            href={personaKitHref(personaId, card.step)}
            data-testid={`persona-kit-card-${card.step}`}
            className="flex h-full min-h-28 flex-col gap-1.5 rounded-2xl border border-line bg-card p-5 hover:border-accent hover:bg-muted"
          >
            <span className="text-base font-semibold text-ink">{t(card.titleKey)}</span>
            <span className="text-sm text-muted-text">{t(card.descriptionKey)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function PersonaKitSave({ personaId, step }: { personaId: string; step: PersonaKitStep }) {
  const { t } = useI18n();
  const result = usePersonaStore((s) => s.result);
  const needsAccount = result !== null && !result.success && result.error === t('publishing.mustSelectAccount');
  const { formState: { errors } } = useFormContext();
  const needsName = Boolean(errors.name) || (result !== null && !result.success && result.error === t('persona.errName'));
  const accountsFailed = usePersonaStore((s) => s.publishingAccountsFailed);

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
      {needsAccount && step !== 'contas' ? (
        <PersonaKitStepAlert
          testId="persona-kit-needs-account"
          message={t('personaKit.needsAccount')}
          href={personaKitHref(personaId, 'contas')}
          action={t('personaKit.goToContas')}
        />
      ) : null}
      {needsName && step !== 'identidade' ? (
        <PersonaKitStepAlert
          testId="persona-kit-needs-name"
          message={t('persona.errName')}
          href={personaKitHref(personaId, 'identidade')}
          action={t('personaKit.goToIdentidade')}
        />
      ) : null}
      {accountsFailed && step !== 'contas' ? (
        <PersonaKitStepAlert
          testId="persona-kit-accounts-failed"
          message={t('persona.publishingAccountsLoadError')}
          href={personaKitHref(personaId, 'contas')}
          action={t('personaKit.goToContas')}
        />
      ) : null}
    </div>
  );
}

function PersonaKitStepAlert({ testId, message, href, action }: { testId: string; message: string; href: string; action: string }) {
  return (
    <p role="alert" data-testid={testId} className="text-center text-sm text-destructive">
      {message}{' '}
      <Link href={href} className="font-semibold underline">
        {action}
      </Link>
    </p>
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
