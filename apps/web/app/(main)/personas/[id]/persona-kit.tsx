'use client';

import { ViewTransition, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { FormProvider } from 'react-hook-form';
import type { PersonaRecord } from '@/lib/api';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { usePersonaStore } from '@/lib/store';
import { personaTransitionName } from '@/lib/persona-transition';
import { samePublishingAccounts } from '@/lib/persona-publishing-accounts';
import { LANGUAGE_TAGS } from '@/lib/relative-time';
import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/providers/registry';
import PersonaAvatar from '@/components/persona-avatar';
import { PROVIDER_LABEL_KEYS, ProviderIcon } from '@/components/provider-icon';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DetailPage, DetailPageHeader } from '@/components/ui/detail-page';
import { InlineFieldError } from '@/components/ui/form-field';
import { SectionHeader } from '@/components/ui/section-header';
import { RouteLoading } from '@/components/ui/route-loading';
import { PersonaAiLabelField } from '../../persona/persona-ai-label-field';
import { PersonaFormSync } from '../../persona/persona-form-sync';
import { PersonaWhopSection } from '../../persona/persona-whop-section';
import { PersonaPhotoRow } from '../../persona/persona-photo-picker';
import { PersonaSubmit } from '../../persona/persona-submit';
import {
  PersonaFeedback,
  PersonaNameField,
  PersonaPageError,
  usePersonaEditForm,
} from '../../persona/persona-form-parts';
import { DeletePersonaModal } from '../delete-persona-modal';
import { PersonaMetricsPanel } from './persona-metrics-panel';

export function PersonaKit({ personaId, openWhop = false }: { personaId: string; openWhop?: boolean }) {
  const { methods, personasQuery, editingPersona } = usePersonaEditForm(personaId);
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const personaLoaded = editingPersona !== undefined;
  const boundAccounts = editingPersona?.boundAccounts;

  useEffect(() => {
    if (boundAccounts === undefined) return;
    const store = usePersonaStore.getState();
    store.setPublishingAccounts(boundAccounts);
    store.setLoadedPublishingAccounts(boundAccounts);
    store.setPublishingAccountsLoaded(true);
  }, [boundAccounts]);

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
        <div data-testid="persona-kit">
          <DetailPage>
            <PersonaHeader persona={editingPersona} editing={editing} onToggleEdit={() => setEditing((current) => !current)} />
            <div className="mt-8">
              {editing ? <PersonaSettings persona={editingPersona} /> : null}
              {!editing && openWhop ? (
                <Disclosure title={t('personaKit.whop')} testId="persona-whop" open>
                  <PersonaWhopSection key={personaId} personaId={personaId} />
                </Disclosure>
              ) : null}
              {!editing && !openWhop ? <PersonaMetricsPanel key={personaId} personaId={personaId} /> : null}
            </div>
            <PersonaSaveBar persona={editingPersona} />
          </DetailPage>
        </div>
      </ViewTransition>
    </FormProvider>
  );
}

function boundProviders(persona: PersonaRecord): SocialProvider[] {
  const accounts = persona.boundAccounts;
  return accounts === undefined ? [] : SOCIAL_PROVIDERS.filter((provider) => accounts[provider].length > 0);
}

function networkCount(persona: PersonaRecord, t: (key: TranslationKey, vars?: Record<string, string | number>) => string): string {
  const count = boundProviders(persona).length;
  return count === 1 ? t('personas.connectedNetwork') : t('personas.connectedNetworks', { count });
}

function PersonaHeader({ persona, editing, onToggleEdit }: { persona: PersonaRecord; editing: boolean; onToggleEdit: () => void }) {
  const { t } = useI18n();
  const unsaved = useUnsavedChanges(persona);
  return (
    <DetailPageHeader
      backHref="/personas"
      backLabel={t('personaKit.back')}
      leading={<PersonaAvatar name={persona.name} avatarUrl={persona.avatarUrl} photoUrl={persona.photoUrl} size={56} />}
      title={persona.name}
      titleTestId="persona-kit-name"
      meta={editing ? undefined : <span>{networkCount(persona, t)}</span>}
      actions={editing && unsaved ? undefined : (
        <Button type="button" variant="outline" className="h-9 min-h-0 px-3" data-testid="persona-edit" aria-expanded={editing} onClick={onToggleEdit}>
          {t(editing ? 'personaKit.viewResults' : 'personaKit.edit')}
        </Button>
      )}
    />
  );
}

function PersonaSettings({ persona }: { persona: PersonaRecord }) {
  const { t, locale } = useI18n();
  const createdOn = new Date(persona.createdAt).toLocaleDateString(LANGUAGE_TAGS[locale], { dateStyle: 'medium' });
  return (
    <section aria-label={t('personaKit.profile')} className="divide-y divide-line *:py-6 [&>*:first-child]:pt-0">
      <PersonaNameField />
      <PersonaPhotoRow />
      <PersonaAiLabelField className="flex-nowrap items-start" />
      <div data-testid="persona-bound-networks">
        <SectionHeader
          title={networkCount(persona, t)}
          actions={(
            <Link href="/personas" className="inline-flex min-h-8 items-center text-sm font-medium text-ink underline-offset-4 hover:underline">
              {t('personaKit.manageNetworks')}
            </Link>
          )}
        />
        <ul className="mt-2 flex flex-wrap items-center gap-4">
          {boundProviders(persona).map((provider) => (
            <li key={provider} title={t(PROVIDER_LABEL_KEYS[provider])} className="flex [&_svg]:size-5">
              <ProviderIcon provider={provider} />
            </li>
          ))}
        </ul>
      </div>
      <div className="flex items-center justify-between gap-3 text-sm text-muted-text">
        <span>{t('personas.createdAt')} {createdOn}</span>
        <PersonaDelete persona={persona} />
      </div>
    </section>
  );
}

function Disclosure({ title, testId, open, children }: { title: string; testId: string; open?: boolean; children: ReactNode }) {
  return (
    <details id={testId} data-testid={testId} open={open} className="group/details">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-xl border border-line bg-card px-5 text-sm font-semibold text-ink transition-colors hover:bg-sunken [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown aria-hidden className="size-4 text-muted-text transition-transform group-open/details:rotate-180" />
      </summary>
      <div className="pt-3">{children}</div>
    </details>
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
  const accountError = result?.success === false && result.code === 'PERSONA_ACCOUNT_REQUIRED';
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
    <div>
      <Button type="button" variant="ghost" size="sm" className="-mr-3 text-destructive hover:bg-destructive-soft hover:text-destructive" onClick={() => setConfirming(true)}>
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
    </div>
  );
}
