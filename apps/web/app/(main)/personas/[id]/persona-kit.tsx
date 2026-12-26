'use client';

import { ViewTransition, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import { FormProvider, useFormContext } from 'react-hook-form';
import type { PersonaRecord } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';
import { usePersonaStore } from '@/lib/store';
import { personaTransitionName } from '@/lib/persona-transition';
import { samePublishingAccounts } from '@/lib/persona-publishing-accounts';
import PersonaAvatar from '@/components/persona-avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { InlineFieldError } from '@/components/ui/form-field';
import { RouteLoading } from '@/components/ui/route-loading';
import { PersonaAiLabelField } from '../../persona/persona-ai-label-field';
import { PersonaFormSync } from '../../persona/persona-form-sync';
import { PersonaBibleSection } from '../../persona/persona-sections';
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
import { DeletePersonaModal } from '../delete-persona-modal';
import { PersonaResults } from './persona-results';

export function PersonaKit({ personaId, openWhop = false }: { personaId: string; openWhop?: boolean }) {
  const { methods, personasQuery, editingPersona } = usePersonaEditForm(personaId);
  const { t } = useI18n();
  const personaLoaded = editingPersona !== undefined;

  useEffect(() => {
    if (!openWhop || !personaLoaded) return;
    const section = document.getElementById('persona-whop');
    if (section !== null && typeof section.scrollIntoView === 'function') {
      section.scrollIntoView({ block: 'start' });
    }
  }, [openWhop, personaLoaded]);

  if (personasQuery.isError) {
    return <PersonaPageError onRetry={async () => { await personasQuery.refetch(); }} isRetrying={personasQuery.isFetching} />;
  }
  if (personasQuery.isPending) return <RouteLoading />;
  if (!editingPersona) {
    return (
      <div className="py-16 text-center">
        <p role="alert" data-testid="persona-kit-not-found" className="text-base text-muted-text">{t('personaKit.notFound')}</p>
        <Button asChild variant="outline" className="mt-4"><Link href="/personas">{t('personaKit.back')}</Link></Button>
      </div>
    );
  }

  return (
    <FormProvider {...methods}>
      <PersonaFormSync />
      <ViewTransition name={personaTransitionName(personaId)} share="persona-expand" default="none">
        <div className="mx-auto max-w-3xl" data-testid="persona-kit">
          <PersonaHeader persona={editingPersona} />
          <div className="mt-8 space-y-8">
            <PersonaResults key={personaId} personaId={personaId} />
            <PersonaPublishingAccountsSection personaId={personaId} />
            <div className="space-y-3">
              <PersonaProfile />
              <Disclosure title={t('personaKit.voice')} testId="persona-voice">
                <PersonaBibleSection key={personaId} personaId={personaId} />
              </Disclosure>
              <Disclosure title={t('personaKit.whop')} testId="persona-whop" open={openWhop || undefined}>
                <PersonaWhopSection key={personaId} personaId={personaId} />
              </Disclosure>
            </div>
            <PersonaDelete persona={editingPersona} />
          </div>
          <PersonaSaveBar persona={editingPersona} />
        </div>
      </ViewTransition>
    </FormProvider>
  );
}

function PersonaHeader({ persona }: { persona: PersonaRecord }) {
  const { t } = useI18n();
  return (
    <header>
      <Link href="/personas" className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-muted-text hover:text-ink">
        <ArrowLeft aria-hidden className="size-4" />
        {t('personaKit.back')}
      </Link>
      <div className="mt-2 flex items-center gap-4">
        <PersonaAvatar name={persona.name} avatarUrl={persona.avatarUrl} photoUrl={persona.photoUrl} size={72} />
        <h1 className="min-w-0 text-3xl leading-tight font-semibold tracking-tight wrap-break-word text-ink sm:text-5xl sm:leading-tight" data-testid="persona-kit-name">
          {persona.name}
        </h1>
      </div>
    </header>
  );
}

function Disclosure({ title, testId, open, children }: { title: string; testId: string; open?: boolean; children: ReactNode }) {
  return (
    <details id={testId} data-testid={testId} open={open} className="group/details">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl bg-sunken px-5 text-base font-semibold text-ink [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown aria-hidden className="size-5 text-muted-text transition-transform group-open/details:rotate-180" />
      </summary>
      <div className="pt-3">{children}</div>
    </details>
  );
}

function PersonaProfile() {
  const { t } = useI18n();
  const { formState: { errors } } = useFormContext();
  const result = usePersonaStore((s) => s.result);
  const needsName = Boolean(errors.name) || (result?.success === false && result.error === t('persona.errName'));
  return (
    <Disclosure title={t('personaKit.profile')} testId="persona-profile" open={needsName || undefined}>
      <Card as="section" className="space-y-6">
        <PersonaNameField />
        <PersonaAvatarSection />
        <PersonaAiLabelField />
      </Card>
    </Disclosure>
  );
}

function useUnsavedChanges(persona: PersonaRecord): boolean {
  return usePersonaStore((s) => (
    s.name !== persona.name
    || s.photo !== null
    || s.aiLabel !== (persona.aiLabel === true)
    || (s.loadedPublishingAccounts !== null && !samePublishingAccounts(s.publishingAccounts, s.loadedPublishingAccounts))
  ));
}

function PersonaSaveBar({ persona }: { persona: PersonaRecord }) {
  const { t } = useI18n();
  const unsaved = useUnsavedChanges(persona);
  const submitting = usePersonaStore((s) => s.isSubmitting);
  const result = usePersonaStore((s) => s.result);
  if (!unsaved && !submitting) {
    return result?.success ? (
      <p role="status" data-testid="persona-kit-saved" className="mt-6 text-center text-sm font-medium text-success">{t('personaKit.saved')}</p>
    ) : null;
  }
  const accountError = result?.success === false && result.error === t('publishing.mustSelectAccount');
  return (
    <div data-testid="persona-save-bar" className="sticky bottom-24 z-20 mt-6 md:bottom-6">
      <Card padding="none" className="flex flex-wrap items-center justify-between gap-3 py-3 pr-3 pl-5 shadow-lg">
        {accountError
          ? <InlineFieldError className="mt-0" message={t('publishing.mustSelectAccount')} />
          : <p className="text-sm font-medium text-ink">{t('personaKit.unsaved')}</p>}
        <PersonaSubmit editId={persona.id} onSaved={() => undefined} compact />
      </Card>
      {result?.success ? null : <PersonaFeedback />}
    </div>
  );
}

function PersonaDelete({ persona }: { persona: PersonaRecord }) {
  const { t } = useI18n();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <Button type="button" variant="ghost" className="text-destructive hover:bg-destructive-soft hover:text-destructive" onClick={() => setConfirming(true)}>
        {t('personas.delete')}
      </Button>
      <DeletePersonaModal
        persona={confirming ? persona : null}
        onClose={() => setConfirming(false)}
        onDeleted={() => {
          void queryClient.invalidateQueries({ queryKey: ['persona-list'] });
          router.push('/personas');
        }}
      />
    </>
  );
}
