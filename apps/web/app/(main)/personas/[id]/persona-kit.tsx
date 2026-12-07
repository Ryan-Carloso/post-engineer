'use client';

import React, { type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSelectedLayoutSegment } from 'next/navigation';
import { FormProvider } from 'react-hook-form';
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
import { CheckIcon } from '@/lib/ui';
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

const STEP_LABEL_KEYS: Record<PersonaKitStep, TranslationKey> = {
  identidade: 'personaKit.stepIdentidade',
  biblia: 'personaKit.stepBiblia',
  roteiros: 'personaKit.stepRoteiros',
  pipeline: 'personaKit.stepPipeline',
  publicacao: 'personaKit.stepPublicacao',
  resultados: 'personaKit.stepResultados',
};

const FORM_STEPS: ReadonlySet<PersonaKitStep> = new Set(['identidade', 'publicacao']);

export function PersonaKit({ personaId, children }: { personaId: string; children?: ReactNode }) {
  const segment = useSelectedLayoutSegment();
  const step: PersonaKitStep = isPersonaKitStep(segment) ? segment : DEFAULT_PERSONA_KIT_STEP;
  const { methods, personasQuery, editingPersona } = usePersonaEditForm(personaId);
  const photo = editingPersona?.photoUrl ?? editingPersona?.avatarUrl;
  const progress = usePersonaKitProgress(personaId, editingPersona ? Boolean(photo) : null);
  const { t } = useI18n();

  if (personasQuery.isError) {
    return <PersonaPageError onRetry={async () => { await personasQuery.refetch(); }} isRetrying={personasQuery.isFetching} />;
  }
  if (personasQuery.isPending) return <PersonaPageSkeleton />;
  if (!editingPersona) {
    return (
      <p role="alert" data-testid="persona-kit-not-found" className="py-16 text-center text-sm text-muted-text">
        {t('personaKit.notFound')}
      </p>
    );
  }

  return (
    <FormProvider {...methods}>
      <PersonaFormSync />
      <div className="space-y-5" data-testid="persona-kit" data-step={step}>
        <PersonaKitHeader persona={editingPersona} personas={personasQuery.data ?? []} step={step} progress={progress} />
        <PersonaKitSteps personaId={personaId} step={step} progress={progress} />
        <div hidden={step !== 'identidade'} className="space-y-5">
          <section className="space-y-6 rounded-2xl border border-line bg-card p-5 shadow-sm sm:p-6">
            <PersonaNameField />
            <PersonaAvatarSection />
          </section>
          <PersonaIdentityCardSection personaId={personaId} />
          <PersonaMemorySection key={`memory-${personaId}`} personaId={personaId} />
          <PersonaPreferencesSection />
        </div>
        <div hidden={step !== 'publicacao'}>
          <PersonaPublishingAccountsSection personaId={personaId} />
        </div>
        {FORM_STEPS.has(step) ? <PersonaKitSave personaId={personaId} step={step} /> : null}
        {step === 'biblia' ? <PersonaBibleSection key={personaId} personaId={personaId} /> : null}
        {step === 'pipeline' ? <PersonaPipelineEditor personaId={personaId} /> : null}
        {step === 'roteiros' ? <PersonaKitRoteiros /> : null}
        {step === 'resultados' ? <PersonaKitResultados /> : null}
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
      ? pipelineData.value.version !== null && parsePersonaPipelineGraph(pipelineData.value.graph).ok
      : null,
    boundAccounts: accountsLoaded && loadedAccounts ? totalBoundAccounts(loadedAccounts) : null,
    publishedPosts: null,
  });
}

type KitPersona = { id: string; name: string; avatarUrl?: string; photoUrl?: string };
type KitProgress = Record<PersonaKitStep, PersonaKitStepState>;

function PersonaKitHeader({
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

  return (
    <header className="overflow-hidden rounded-2xl border border-line bg-card shadow-sm">
      <div
        aria-hidden="true"
        data-testid="persona-kit-cover"
        className="h-20 sm:h-24"
        style={{ background: `linear-gradient(135deg, hsl(${hue} 70% 62%), hsl(${(hue + 40) % 360} 70% 48%))` }}
      />
      <div className="-mt-9 flex flex-wrap items-end gap-3 px-4 pb-4 sm:px-6">
        <span className="rounded-full border-4 border-card bg-card">
          <PersonaAvatar name={persona.name} avatarUrl={persona.avatarUrl} photoUrl={persona.photoUrl} size={64} />
        </span>
        <div className="min-w-0 flex-1 pb-1">
          <Link href="/personas" className="text-xs font-medium text-muted-text hover:text-ink">
            ← {t('personaKit.back')}
          </Link>
          <h1 className="truncate text-xl font-semibold tracking-tight text-ink" data-testid="persona-kit-name">
            {persona.name}
          </h1>
          <p className="text-sm text-muted-text" data-testid="persona-kit-progress">
            {t('personaKit.progress', { done: String(done), total: String(PERSONA_KIT_STEPS.length) })}
          </p>
        </div>
        {personas.length > 1 ? (
          <div className="w-full sm:w-56">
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
    </header>
  );
}

function PersonaKitSteps({ personaId, step, progress }: { personaId: string; step: PersonaKitStep; progress: KitProgress }) {
  const { t } = useI18n();
  return (
    <nav
      aria-label={t('personaKit.stepsLabel')}
      className="sticky top-0 z-10 -mx-1 bg-background/95 p-1 backdrop-blur"
    >
      <ol className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-card p-1 min-[700px]:grid-cols-6">
        {PERSONA_KIT_STEPS.map((item, index) => {
          const active = item === step;
          const done = progress[item] === 'done';
          return (
            <li key={item}>
              <Link
                href={personaKitHref(personaId, item)}
                aria-current={active ? 'step' : undefined}
                data-testid={`persona-kit-step-${item}`}
                data-state={progress[item]}
                className={
                  active
                    ? 'flex min-h-11 items-center justify-center gap-1 rounded-lg bg-accent px-1 text-[13px] font-semibold text-on-ink min-[700px]:gap-1.5 min-[700px]:px-2 min-[700px]:text-sm'
                    : 'flex min-h-11 items-center justify-center gap-1 rounded-lg px-1 text-[13px] text-muted-text hover:bg-muted hover:text-ink min-[700px]:gap-1.5 min-[700px]:px-2 min-[700px]:text-sm'
                }
              >
                {done ? (
                  <span className="flex size-4 items-center justify-center" aria-label={t('personaKit.stepDone')}>
                    <CheckIcon />
                  </span>
                ) : (
                  <span aria-hidden="true" className="text-xs tabular-nums opacity-70">{index + 1}</span>
                )}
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
      {needsAccount && step !== 'publicacao' ? (
        <p role="alert" data-testid="persona-kit-needs-account" className="text-center text-sm text-destructive">
          {t('personaKit.needsAccount')}{' '}
          <Link href={personaKitHref(personaId, 'publicacao')} className="font-semibold underline">
            {t('personaKit.goToPublicacao')}
          </Link>
        </p>
      ) : null}
    </div>
  );
}

function PersonaKitPlaceholder({ title, hint, links }: { title: string; hint: string; links: { href: string; label: string }[] }) {
  return (
    <section className="rounded-2xl border border-line bg-card p-5 shadow-sm sm:p-6">
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      <p className="mt-1 text-sm text-muted-text">{hint}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {links.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="inline-flex min-h-11 items-center rounded-lg border border-line px-4 text-sm font-medium text-ink hover:bg-muted"
          >
            {link.label}
          </Link>
        ))}
      </div>
    </section>
  );
}

function PersonaKitRoteiros() {
  const { t } = useI18n();
  return (
    <PersonaKitPlaceholder
      title={t('personaKit.roteirosTitle')}
      hint={t('personaKit.roteirosHint')}
      links={[
        { href: '/posts/scripts', label: t('personaKit.openScripts') },
        { href: '/recipes', label: t('personaKit.openPrompts') },
      ]}
    />
  );
}

function PersonaKitResultados() {
  const { t } = useI18n();
  return (
    <PersonaKitPlaceholder
      title={t('personaKit.resultadosTitle')}
      hint={t('personaKit.resultadosHint')}
      links={[{ href: '/metrics', label: t('personaKit.openMetrics') }]}
    />
  );
}
