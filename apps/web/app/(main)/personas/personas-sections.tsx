'use client';

import { ViewTransition } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { PersonaRecord } from '@/lib/api';
import PersonaAvatar from '@/components/persona-avatar';
import { ProviderIcon } from '@/components/provider-icon';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/lib/i18n/provider';
import { personaKitHref } from '@/lib/persona-kit';
import { emptyPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import { personaTransitionName } from '@/lib/persona-transition';
import { SOCIAL_PROVIDERS } from '@/lib/providers/registry';

export function PersonasList({ personas }: { personas: PersonaRecord[] }) {
  return (
    <div className="grid motion-stagger grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {personas.map((persona) => (
        <ViewTransition key={persona.id} name={personaTransitionName(persona.id)} share="persona-expand" default="none">
          <PersonaCard persona={persona} />
        </ViewTransition>
      ))}
    </div>
  );
}

function PersonaCard({ persona }: { persona: PersonaRecord }) {
  const { t } = useI18n();
  const boundAccounts = persona.boundAccounts ?? emptyPersonaDefaultAccounts();
  const boundProviders = SOCIAL_PROVIDERS.filter((provider) => boundAccounts[provider].length > 0);
  return (
    <Card padding="none" className="group transition-colors hover:border-muted-text">
      <Link href={personaKitHref(persona.id)} className="flex min-h-24 items-center gap-4 p-4">
        <PersonaAvatar avatarUrl={persona.avatarUrl} photoUrl={persona.photoUrl} name={persona.name} size={56} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-lg font-semibold tracking-tight text-ink">{persona.name}</span>
          {boundProviders.length > 0 ? (
            <span className="mt-1.5 flex flex-wrap items-center gap-2">
              <span className="sr-only">{t('personas.boundAccountsLabel')}</span>
              {boundProviders.map((provider) => (
                <span key={provider} className="inline-flex items-center gap-1 text-xs font-medium text-muted-text [&_svg]:size-4">
                  <ProviderIcon provider={provider} />
                  {boundAccounts[provider].length > 1 ? `×${boundAccounts[provider].length}` : null}
                </span>
              ))}
            </span>
          ) : (
            <Badge variant="warning" className="mt-1.5">{t('personas.noBoundAccounts')}</Badge>
          )}
        </span>
        <ChevronRight aria-hidden className="size-5 shrink-0 text-faint transition-transform group-hover:translate-x-0.5" />
      </Link>
    </Card>
  );
}
