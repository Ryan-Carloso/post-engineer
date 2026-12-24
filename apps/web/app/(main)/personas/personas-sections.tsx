'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import type { PersonaRecord } from '@/lib/api';
import { DeletePersonaModal } from './delete-persona-modal';
import PersonaAvatar from '@/components/persona-avatar';
import { ProviderIcon } from '@/components/provider-icon';
import { emptyPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import { SOCIAL_PROVIDERS } from '@/lib/providers/registry';
import { useI18n } from '@/lib/i18n/provider';
import { personaKitHref } from '@/lib/persona-kit';
import { PlusIcon, TrashIcon } from '@/lib/ui';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

export const PersonasList = ({ personas }: { personas: PersonaRecord[] }) => {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [deletingPersona, setDeletingPersona] = useState<PersonaRecord | null>(null);

  return (
    <Card as="section">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {personas.map((persona) => (
          <PersonaCard key={persona.id} persona={persona} onDeleteRequest={setDeletingPersona} />
        ))}
        <Link
          href="/persona"
          className="group flex min-h-30 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line bg-card/60 px-4 py-6 text-sm font-medium text-muted-text transition-all hover:border-accent/50 hover:bg-accent/5 hover:text-accent"
        >
          <span className="flex size-10 items-center justify-center rounded-full bg-sunken text-faint transition-colors group-hover:bg-accent/10 group-hover:text-accent [&_svg]:size-5">
            <PlusIcon />
          </span>
          {t('personas.createNew')}
        </Link>
      </div>
      <DeletePersonaModal
        persona={deletingPersona}
        onClose={() => setDeletingPersona(null)}
        onDeleted={() => {
          void queryClient.refetchQueries({ queryKey: ['persona-list'] });
        }}
      />
    </Card>
  );
};

const PersonaCard = ({
  persona,
  onDeleteRequest,
}: {
  persona: PersonaRecord;
  onDeleteRequest: (persona: PersonaRecord) => void;
}) => {
  const { t } = useI18n();
  const boundAccounts = persona.boundAccounts ?? emptyPersonaDefaultAccounts();
  const boundProviders = SOCIAL_PROVIDERS.filter(
    (provider) => boundAccounts[provider].length > 0,
  );

  return (
    <Card padding="none" className="group relative flex min-h-30 items-center gap-4 p-4 transition-all hover:-translate-y-0.5 hover:border-line hover:shadow-md">
      <Link
        href={personaKitHref(persona.id)}
        aria-label={t('personas.details')}
        className="flex min-w-0 flex-1 items-center gap-4"
      >
        <div className="flex shrink-0 flex-col items-center gap-1">
          <PersonaAvatar
            avatarUrl={persona.avatarUrl}
            photoUrl={persona.photoUrl}
            name={persona.name}
            size={56}
          />
          <span className="text-xxs font-medium whitespace-nowrap text-muted-text">
            {t('persona.photoLabel')}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-ink">{persona.name}</div>
          {boundProviders.length > 0 ? (
            <div
              className="mt-1.5 flex flex-wrap items-center gap-1"
              aria-label={t('personas.boundAccountsLabel')}
            >
              {boundProviders.map((provider) => (
                <Badge
                  key={provider}
                  variant="muted"
                  className="gap-1 [&_svg]:size-3.5"
                >
                  <ProviderIcon provider={provider} />
                  {boundAccounts[provider].length > 1
                    ? `×${boundAccounts[provider].length}`
                    : null}
                </Badge>
              ))}
            </div>
          ) : (
            <Badge variant="danger" className="mt-1.5 gap-1.5">
              {t('personas.noBoundAccounts')}
            </Badge>
          )}
        </div>
      </Link>
      <Button variant="ghost"
        type="button"
        aria-label={t('personas.delete')}
        title={t('personas.delete')}
        onClick={() => onDeleteRequest(persona)}
        className="absolute top-2.5 right-2.5 flex size-8 shrink-0 items-center justify-center rounded-lg text-faint transition-colors group-hover:text-faint hover:bg-destructive-soft hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500 disabled:opacity-50 [&_svg]:size-4"
      >
        <TrashIcon />
      </Button>
    </Card>
  );
};
