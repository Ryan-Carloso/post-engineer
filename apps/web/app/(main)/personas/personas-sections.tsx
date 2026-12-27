'use client';

import { ViewTransition, useCallback, useMemo, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { PersonaRecord } from '@/lib/api';
import PersonaAvatar from '@/components/persona-avatar';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { InlineFieldError } from '@/components/ui/form-field';
import { useI18n } from '@/lib/i18n/provider';
import { personaKitHref } from '@/lib/persona-kit';
import { emptyPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import { personaTransitionName } from '@/lib/persona-transition';
import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/providers/registry';
import { PersonaNetworks, type ChannelAccounts } from './persona-networks';
import { connectedBinding, usePersonaBinding } from './use-persona-binding';

export function PersonasList({ personas, channels }: { personas: PersonaRecord[]; channels: ChannelAccounts | null }) {
  return (
    <div className="space-y-5">
      {personas.map((persona) => (
        <ViewTransition key={persona.id} name={personaTransitionName(persona.id)} share="persona-expand" default="none">
          <Card as="section" aria-label={persona.name} className="space-y-5">
            <PersonaHeader persona={persona} channels={channels} />
            {channels === null ? null : <PersonaChannels persona={persona} channels={channels} />}
          </Card>
        </ViewTransition>
      ))}
    </div>
  );
}

function PersonaHeader({ persona, channels }: { persona: PersonaRecord; channels: ChannelAccounts | null }) {
  const { t } = useI18n();
  return (
    <Link href={personaKitHref(persona.id)} className="group flex items-center gap-4 rounded-lg">
      <PersonaAvatar avatarUrl={persona.avatarUrl} photoUrl={persona.photoUrl} name={persona.name} size={56} />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-xl font-semibold tracking-tight text-ink">{persona.name}</h2>
        {channels === null ? null : <NetworkCount persona={persona} channels={channels} />}
      </div>
      <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-muted-text group-hover:text-ink">
        {t('personas.open')}
        <ChevronRight aria-hidden className="size-5 transition-transform group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}

function NetworkCount({ persona, channels }: { persona: PersonaRecord; channels: ChannelAccounts }): ReactNode {
  const { t } = useI18n();
  const accounts = connectedBinding(persona.boundAccounts ?? emptyPersonaDefaultAccounts(), channels.connected);
  const count = SOCIAL_PROVIDERS.filter((provider) => accounts[provider].length > 0).length;
  if (count === 0) return <Badge variant="warning" className="mt-1">{t('personas.noBoundAccounts')}</Badge>;
  return (
    <span className="mt-0.5 block text-sm text-muted-text">
      {count === 1 ? t('personas.connectedNetwork') : t('personas.connectedNetworks', { count })}
    </span>
  );
}

function PersonaChannels({ persona, channels }: { persona: PersonaRecord; channels: ChannelAccounts }) {
  const { t } = useI18n();
  const { mutate, isError } = usePersonaBinding(persona.id);
  const accounts = useMemo(
    () => connectedBinding(persona.boundAccounts ?? emptyPersonaDefaultAccounts(), channels.connected),
    [persona.boundAccounts, channels.connected],
  );
  const onBind = useCallback((provider: SocialProvider, accountId: string) => mutate({ provider, accountId, bound: true }), [mutate]);
  const onUnbind = useCallback((provider: SocialProvider, accountId: string) => mutate({ provider, accountId, bound: false }), [mutate]);
  return (
    <>
      <PersonaNetworks
        ownerId={persona.id}
        name={persona.name}
        accounts={accounts}
        channels={channels}
        keepOne
        onBind={onBind}
        onUnbind={onUnbind}
      />
      {isError ? <InlineFieldError message={t('persona.publishingAccountsSaveError')} /> : null}
    </>
  );
}
