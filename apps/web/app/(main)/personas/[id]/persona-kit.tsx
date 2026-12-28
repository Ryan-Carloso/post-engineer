'use client';

import { ViewTransition, useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import { usePersonaListQuery, type PersonaRecord } from '@/lib/api';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { personaTransitionName } from '@/lib/persona-transition';
import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/providers/registry';
import PersonaAvatar from '@/components/persona-avatar';
import { Button } from '@/components/ui/button';
import { DetailPage, DetailPageHeader } from '@/components/ui/detail-page';
import { RouteLoading } from '@/components/ui/route-loading';
import { PersonaPageError } from '../../persona/persona-form-parts';
import { PersonaWhopSection } from '../../persona/persona-whop-section';
import { PersonaMetricsPanel } from './persona-metrics-panel';
import { PersonaCoverageWarning } from './persona-coverage-warning';

export function PersonaKit({ personaId, openWhop = false }: { personaId: string; openWhop?: boolean }) {
  const personasQuery = usePersonaListQuery();
  const { t } = useI18n();
  const persona = personasQuery.data?.find((item) => item.id === personaId);
  const personaLoaded = persona !== undefined;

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
  if (persona === undefined) {
    return (
      <div className="py-16 text-center">
        <p role="alert" data-testid="persona-kit-not-found" className="text-base text-muted-text">{t('personaKit.notFound')}</p>
        <Button asChild variant="outline" className="mt-4"><Link href="/personas">{t('personaKit.back')}</Link></Button>
      </div>
    );
  }

  return (
    <ViewTransition name={personaTransitionName(personaId)} share="persona-expand" default="none">
      <div data-testid="persona-kit">
        <DetailPage>
          <PersonaHeader persona={persona} />
          <div className="mt-8 space-y-8">
            <PersonaCoverageWarning key={`coverage-${personaId}`} personaId={personaId} />
            {openWhop ? (
              <Disclosure title={t('personaKit.whop')} testId="persona-whop" open>
                <PersonaWhopSection key={personaId} personaId={personaId} />
              </Disclosure>
            ) : (
              <PersonaMetricsPanel key={personaId} personaId={personaId} />
            )}
          </div>
        </DetailPage>
      </div>
    </ViewTransition>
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

function PersonaHeader({ persona }: { persona: PersonaRecord }) {
  const { t } = useI18n();
  return (
    <DetailPageHeader
      backHref="/personas"
      backLabel={t('personaKit.back')}
      leading={<PersonaAvatar name={persona.name} avatarUrl={persona.avatarUrl} photoUrl={persona.photoUrl} size={56} />}
      title={persona.name}
      titleTestId="persona-kit-name"
      meta={<span>{networkCount(persona, t)}</span>}
    />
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
