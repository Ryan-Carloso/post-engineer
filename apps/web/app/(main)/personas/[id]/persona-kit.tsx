'use client';

import React, { type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSelectedLayoutSegment } from 'next/navigation';
import { FormProvider, useFormContext } from 'react-hook-form';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { usePersonaStore } from '@/lib/store';
import { totalBoundAccounts } from '@/lib/persona-publishing-accounts';
import { usePersonaBibleQuery } from '@/lib/persona-bible-api';
import { usePersonaIdentityCardQuery } from '@/lib/persona-identity-card-api';
import { usePersonaPipelineQuery } from '@/lib/persona-pipeline-api';
import { isPersonaBibleEmpty } from '@/lib/contracts/persona-bible';
import { parsePersonaPipelineGraph } from '@/lib/contracts/persona-pipeline';
import {
  DEFAULT_PERSONA_KIT_STEP,
  PERSONA_KIT_STEPS,
  isPersonaKitStep,
  personaKitDoneCount,
  personaKitHref,
  personaKitHue,
  personaKitProgress,
  type PersonaKitStep,
  type PersonaKitStepState,
} from '@/lib/persona-kit';
import PersonaAvatar from '@/components/persona-avatar';
import { SelectField } from '@/components/ui/select';
import { Card } from '@/components/ui/card';
import { PersonaFormSync } from '../../persona/persona-form-sync';
import { PersonaPageSkeleton } from '../../persona/persona-page-skeleton';
import { PersonaIdentityCardSection } from '../../persona/persona-identity-card-section';
import { PersonaBibleSection } from '../../persona/persona-bible-section';
import { PersonaMemorySection } from '../../persona/persona-memory-section';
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

const STEP_LABEL_KEYS: Record<PersonaKitStep, TranslationKey> = {
  identidade: 'personaKit.stepIdentidade',
  personalidade: 'personaKit.stepPersonalidade',
  roteiros: 'personaKit.stepRoteiros',
  pipeline: 'personaKit.stepPipeline',
  contas: 'personaKit.stepContas',
  resultados: 'personaKit.stepResultados',
};

const FORM_STEPS: ReadonlySet<PersonaKitStep> = new Set(['identidade', 'contas']);

export function PersonaKit({ personaId, children }: { personaId: string; children?: ReactNode }) {
  const segment = useSelectedLayoutSegment();
  const step: PersonaKitStep = isPersonaKitStep(segment) ? segment : DEFAULT_PERSONA_KIT_STEP;
  const { methods, personasQuery, editingPersona } = usePersonaEditForm(personaId);
  const photo = editingPersona?.photoUrl ?? editingPersona?.avatarUrl;
  const progress = usePersonaKitProgress(personaId, editingPersona ? Boolean(photo) : null);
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

  return (
    <FormProvider {...methods}>
      <PersonaFormSync />
      <div
        className={step === 'pipeline' ? 'space-y-5 bg-[#070914] px-4 pt-4 pb-20 sm:px-6 md:px-8 md:pt-8 md:pb-10 lg:px-10' : 'space-y-5'}
        data-testid="persona-kit"
        data-step={step}
      >
        <PersonaKitHeader persona={editingPersona} personas={personasQuery.data ?? []} step={step} progress={progress} />
        {step !== 'pipeline' ? <PersonaKitSteps personaId={personaId} step={step} progress={progress} /> : null}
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
        {FORM_STEPS.has(step) ? <PersonaKitSave personaId={personaId} step={step} /> : null}
        {step === 'personalidade' ? <PersonaBibleSection key={personaId} personaId={personaId} /> : null}
        {step === 'pipeline' ? (
          <div className="-mx-4 sm:-mx-6 md:-mx-8 lg:-mx-10">
            <PersonaPipelineEditor personaId={personaId} />
          </div>
        ) : null}
        {step === 'roteiros' ? <PersonaKitRoteiros key={personaId} personaId={personaId} /> : null}
        {step === 'resultados' ? <MetricsDashboard key={personaId} personaId={personaId} /> : null}
        {children}
      </div>
    </FormProvider>
  );
}

function usePersonaKitProgress(personaId: string, hasPhoto: boolean | null) {
  const identityCard = usePersonaIdentityCardQuery(personaId);
  const bible = usePersonaBibleQuery(personaId);
  const pipeline = usePersonaPipelineQuery(personaId);
  const accountsLoaded = usePersonaStore((s) => s.publishingAccountsLoaded);
  const loadedAccounts = usePersonaStore((s) => s.loadedPublishingAccounts);

  const pipelineData = pipeline.data;
  return personaKitProgress({
    hasPhoto,
    hasIdentityCard: identityCard.isSuccess ? identityCard.data !== null : null,
    hasBible: bible.isSuccess ? bible.data.bible !== null && !isPersonaBibleEmpty(bible.data.bible) : null,
    linkedPrompts: null,
    pipelineValid: pipelineData?.ok
      ? pipelineData.value.version !== null && parsePersonaPipelineGraph(pipelineData.value.graph, true).ok
      : null,
    boundAccounts: accountsLoaded && loadedAccounts ? totalBoundAccounts(loadedAccounts) : null,
    publishedPosts: null,
  });
}

type KitPersona = { id: string; name: string; avatarUrl?: string; photoUrl?: string };
type KitProgress = Record<PersonaKitStep, PersonaKitStepState>;

export function PersonaKitHeader({
  persona,
  personas,
  step,
  progress,
}: {
  persona: KitPersona;
  personas: readonly KitPersona[];
  step: PersonaKitStep;
  progress: KitProgress;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const hue = personaKitHue(persona.id);
  const done = personaKitDoneCount(progress);
  const headerContent = (
    <>
      {step === 'pipeline' ? null : (
        <div
          aria-hidden="true"
          data-testid="persona-kit-cover"
          className="h-20 sm:h-24"
          style={{ background: `linear-gradient(135deg, hsl(${hue} 70% 62%), hsl(${(hue + 40) % 360} 70% 48%))` }}
        />
      )}
      <div className={step === 'pipeline' ? 'flex flex-wrap items-center gap-3 px-4 py-2.5 sm:px-6' : '-mt-9 flex flex-wrap items-start gap-3 px-4 pb-4 sm:px-6'}>
        <span className="rounded-full border-4 border-card bg-card">
          <PersonaAvatar name={persona.name} avatarUrl={persona.avatarUrl} photoUrl={persona.photoUrl} size={step === 'pipeline' ? 40 : 64} />
        </span>
        <div className={step === 'pipeline' ? 'min-w-0 flex-1' : 'min-w-0 flex-1 pt-11'}>
          <h1 className={step === 'pipeline' ? 'truncate text-base font-semibold tracking-tight text-ink' : 'truncate text-xl font-semibold tracking-tight text-ink'} data-testid="persona-kit-name">
            {persona.name}
          </h1>
          <p className={step === 'pipeline' ? 'text-xs text-muted-text' : 'text-sm text-muted-text'} data-testid="persona-kit-progress">
            {t('personaKit.progress', { done: String(done), total: String(PERSONA_KIT_STEPS.length) })}
          </p>
        </div>
        {step === 'pipeline' ? (
          <div className="ml-auto w-full shrink-0 lg:w-auto">
            <PersonaKitSteps personaId={persona.id} step={step} progress={progress} inline />
          </div>
        ) : null}
        {personas.length > 1 ? (
          <div className="w-full sm:w-56 sm:self-end">
            <SelectField
              aria-label={t('personaKit.switchPersona')}
              data-testid="persona-kit-switch"
              value={persona.id}
              options={personas.map((item) => ({ value: item.id, label: item.name }))}
              onValueChange={(next) => router.push(personaKitHref(next, step))}
              className="min-h-11"
            />
          </div>
        ) : null}
      </div>
    </>
  );

  return (
    <div className="space-y-2">
      <Link href="/personas" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-text hover:text-ink">
        <span aria-hidden="true">←</span>
        {t('personaKit.back')}
      </Link>
      {step === 'pipeline' ? (
        <header>{headerContent}</header>
      ) : (
        <Card as="header" variant="clipped" padding="none">
          {headerContent}
        </Card>
      )}
    </div>
  );
}

function stepLinkClass(inline: boolean, active: boolean): string {
  if (inline && active) {
    return 'flex items-center gap-1 whitespace-nowrap rounded-full bg-white px-2.5 py-1.5 text-[13px] font-semibold text-[#0b1220] shadow-sm';
  }
  if (inline) {
    return 'flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1.5 text-[13px] text-muted-text hover:bg-muted hover:text-ink';
  }
  if (active) {
    return 'flex min-h-11 items-center justify-center gap-1 rounded-lg bg-white px-1 text-[13px] font-semibold text-[#0b1220] shadow-sm @3xl:gap-1.5 @3xl:px-2 @3xl:text-sm';
  }
  return 'flex min-h-11 items-center justify-center gap-1 rounded-lg px-1 text-[13px] text-muted-text hover:bg-muted hover:text-ink @3xl:gap-1.5 @3xl:px-2 @3xl:text-sm';
}

export function PersonaKitSteps({ personaId, step, progress, inline = false }: { personaId: string; step: PersonaKitStep; progress: KitProgress; inline?: boolean }) {
  const { t } = useI18n();
  return (
    <nav
      aria-label={t('personaKit.stepsLabel')}
      className={inline ? '@container min-w-0' : '@container sticky top-0 z-10 -mx-1 bg-surface/95 p-1 backdrop-blur'}
    >
      <ol className={inline ? 'flex flex-wrap items-center justify-end gap-1 lg:flex-nowrap' : 'grid grid-cols-3 gap-1 rounded-xl border border-line bg-card p-1 @3xl:grid-cols-6'}>
        {PERSONA_KIT_STEPS.map((item, index) => {
          const active = item === step;
          return (
            <li key={item}>
              <Link
                href={personaKitHref(personaId, item)}
                aria-current={active ? 'step' : undefined}
                data-testid={`persona-kit-step-${item}`}
                data-state={progress[item]}
                className={stepLinkClass(inline, active)}
              >
                <span aria-hidden="true" className="text-xs tabular-nums opacity-70">{index + 1}</span>
                <span className="truncate">{t(STEP_LABEL_KEYS[item])}</span>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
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

export function PersonaKitStepAlert({ testId, message, href, action }: { testId: string; message: string; href: string; action: string }) {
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
