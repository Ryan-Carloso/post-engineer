'use client';

import React, { ViewTransition, useEffect, useRef, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { useSelectedLayoutSegment } from 'next/navigation';
import { FormProvider, useFormContext } from 'react-hook-form';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { usePersonaStore } from '@/lib/store';
import { PERSONA_KIT_HOME, isPersonaKitStep, personaKitHref, type PersonaKitStep } from '@/lib/persona-kit';
import { personaTransitionName } from '@/lib/persona-transition';
import { cn } from '@/lib/utils';
import { SlidingHighlight } from '@/components/motion/sliding-highlight';
import PersonaAvatar from '@/components/persona-avatar';
import { Card } from '@/components/ui/card';
import { PersonaFormSync } from '../../persona/persona-form-sync';
import { RouteLoading } from '@/components/ui/route-loading';
import { PersonaBibleSection, PersonaIdentityCardSection, PersonaMemorySection } from '../../persona/persona-sections';
import { PersonaPreferencesSection } from '../../persona/persona-preferences-section';
import { PersonaPublishingAccountsSection } from '../../persona/persona-publishing-accounts-section';
import { PersonaWhopSection } from '../../persona/persona-whop-section';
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
import PersonaPromptsSection from './persona-prompts-section';

const KIT_TABS: readonly { step: PersonaKitStep; titleKey: TranslationKey }[] = [
  { step: 'resultados', titleKey: 'personaKit.stepResultados' },
  { step: 'prompts', titleKey: 'personaKit.stepPrompts' },
  { step: 'roteiros', titleKey: 'personaKit.stepRoteiros' },
  { step: 'contas', titleKey: 'personaKit.stepContas' },
  { step: 'identidade', titleKey: 'personaKit.stepIdentidade' },
  { step: 'personalidade', titleKey: 'personaKit.stepPersonalidade' },
];

export function PersonaKit({ personaId, children }: { personaId: string; children?: ReactNode }) {
  const segment = useSelectedLayoutSegment();
  const { methods, personasQuery, editingPersona } = usePersonaEditForm(personaId);
  const { t } = useI18n();

  if (segment !== null && !isPersonaKitStep(segment)) return <>{children}</>;
  if (personasQuery.isError) {
    return <PersonaPageError onRetry={async () => { await personasQuery.refetch(); }} isRetrying={personasQuery.isFetching} />;
  }
  if (personasQuery.isPending) return <RouteLoading />;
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

  const step = isPersonaKitStep(segment) ? segment : PERSONA_KIT_HOME;

  return (
    <FormProvider {...methods}>
      <PersonaFormSync />
      <ViewTransition name={personaTransitionName(personaId)} share="persona-expand" default="none">
        <div className="space-y-5" data-testid="persona-kit">
          <header className="flex items-center gap-3">
            <Link
              href="/personas"
              aria-label={t('personaKit.back')}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-text hover:bg-sunken hover:text-ink"
            >
              <ArrowLeft aria-hidden className="size-5" />
            </Link>
            <PersonaAvatar name={editingPersona.name} avatarUrl={editingPersona.avatarUrl} photoUrl={editingPersona.photoUrl} size={40} />
            <h1 className="min-w-0 truncate text-2xl leading-tight font-semibold tracking-tight text-ink" data-testid="persona-kit-name">
              {editingPersona.name}
            </h1>
          </header>
          <PersonaKitTabs personaId={personaId} step={step} />
          <PersonaKitArea personaId={personaId} step={step} />
          {children}
        </div>
      </ViewTransition>
    </FormProvider>
  );
}

function PersonaKitTabs({ personaId, step }: { personaId: string; step: PersonaKitStep }) {
  const { t } = useI18n();
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>("[aria-current='page']");
    if (!nav || !active) return;
    nav.scrollLeft = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
  }, [step]);

  return (
    <nav
      ref={navRef}
      aria-label={t('personaKit.tabsLabel')}
      className="relative flex scrollbar-none gap-1 overflow-x-auto border-b border-line"
    >
      <SlidingHighlight activeSelector="[aria-current='page']" className="border-b-2 border-brand" />
      {KIT_TABS.map((tab) => (
        <Link
          key={tab.step}
          href={personaKitHref(personaId, tab.step)}
          scroll={false}
          aria-current={tab.step === step ? 'page' : undefined}
          data-testid={`persona-kit-tab-${tab.step}`}
          className={cn(
            'relative flex min-h-11 shrink-0 items-center px-3 text-sm font-medium transition-colors',
            tab.step === step ? 'text-ink' : 'text-muted-text hover:text-ink',
          )}
        >
          {t(tab.titleKey)}
        </Link>
      ))}
    </nav>
  );
}

function PersonaKitArea({ personaId, step }: { personaId: string; step: PersonaKitStep }) {
  const { t } = useI18n();
  if (step === 'prompts') return <PersonaPromptsSection key={personaId} personaId={personaId} />;
  if (step === 'personalidade') return <PersonaBibleSection key={personaId} personaId={personaId} />;
  if (step === 'roteiros') return <ScriptsList key={personaId} personaId={personaId} />;
  if (step === 'resultados') return <MetricsDashboard key={personaId} personaId={personaId} />;
  return (
    <>
      <div hidden={step !== 'identidade'} className="max-w-3xl space-y-5">
        <Card as="section" className="space-y-6">
          <PersonaNameField />
          <PersonaAvatarSection />
        </Card>
        <PersonaMemorySection key={`memory-${personaId}`} personaId={personaId} />
        <PersonaPreferencesSection />
        <details>
          <summary className="cursor-pointer rounded-lg py-2 text-sm font-semibold text-ink">{t('personaKit.identityCardToggle')}</summary>
          <div className="mt-3">
            <PersonaIdentityCardSection personaId={personaId} />
          </div>
        </details>
      </div>
      <div hidden={step !== 'contas'} className="max-w-3xl space-y-5">
        <PersonaPublishingAccountsSection personaId={personaId} />
        <PersonaWhopSection key={personaId} personaId={personaId} />
      </div>
      <PersonaKitSave personaId={personaId} step={step} />
    </>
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
    <div className="max-w-3xl space-y-4">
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
