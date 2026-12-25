'use client';

import React, { useState, ViewTransition } from 'react';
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
import { TrashIcon } from '@/lib/ui';
import { personaTransitionName } from '@/lib/persona-transition';
import { useDeleteCollapse } from '@/hooks/use-delete-collapse';
import { Hint } from '@/components/motion/hint';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

function personaKey(persona: PersonaRecord): string {
  return persona.id;
}

export const PersonasList = ({ personas }: { personas: PersonaRecord[] }) => {
  const queryClient = useQueryClient();
  const [deletingPersona, setDeletingPersona] = useState<PersonaRecord | null>(null);

  const { rows, listRef } = useDeleteCollapse<PersonaRecord, HTMLDivElement>(personas, personaKey);

  return (
    <section>
      <div ref={listRef} className="grid motion-stagger grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map(({ item: persona, leaving }) => (
          <ViewTransition key={persona.id} name={personaTransitionName(persona.id)} share="persona-expand" default="none">
            <PersonaCard persona={persona} leaving={leaving} onDeleteRequest={setDeletingPersona} />
          </ViewTransition>
        ))}
      </div>
      <DeletePersonaModal
        persona={deletingPersona}
        onClose={() => setDeletingPersona(null)}
        onDeleted={() => {
          void queryClient.refetchQueries({ queryKey: ['persona-list'] });
        }}
      />
    </section>
  );
};

const PersonaCard = ({
  persona,
  leaving,
  onDeleteRequest,
}: {
  persona: PersonaRecord;
  leaving: boolean;
  onDeleteRequest: (persona: PersonaRecord) => void;
}) => {
  const { t } = useI18n();
  const boundAccounts = persona.boundAccounts ?? emptyPersonaDefaultAccounts();
  const boundProviders = SOCIAL_PROVIDERS.filter(
    (provider) => boundAccounts[provider].length > 0,
  );

  return (
    <Card padding="none" inert={leaving} className="group relative flex min-h-30 items-center gap-4 p-4 transition-all hover:border-muted-text">
      <Link
        href={personaKitHref(persona.id)}
        aria-label={t('personas.details')}
        className="flex min-w-0 flex-1 items-center gap-4"
      >
        <PersonaAvatar avatarUrl={persona.avatarUrl} photoUrl={persona.photoUrl} name={persona.name} size={56} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-base font-semibold text-ink">{persona.name}</div>
          {boundProviders.length > 0 ? (
            <div
              className="mt-1.5 flex flex-wrap items-center gap-2"
              aria-label={t('personas.boundAccountsLabel')}
            >
              {boundProviders.map((provider) => (
                <span key={provider} className="inline-flex items-center gap-1 text-xs font-medium text-muted-text [&_svg]:size-4">
                  <ProviderIcon provider={provider} />
                  {boundAccounts[provider].length > 1
                    ? `×${boundAccounts[provider].length}`
                    : null}
                </span>
              ))}
            </div>
          ) : (
            <Badge variant="warning" className="mt-1.5">
              {t('personas.noBoundAccounts')}
            </Badge>
          )}
        </div>
      </Link>
      <Hint label={t('personas.delete')}>
        <Button variant="ghost"
          type="button"
          aria-label={t('personas.delete')}
          onClick={() => onDeleteRequest(persona)}
          className="absolute top-2.5 right-2.5 flex size-8 shrink-0 items-center justify-center rounded-lg text-faint transition-colors group-hover:text-faint hover:bg-destructive-soft hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500 disabled:opacity-50 [&_svg]:size-4"
        >
          <TrashIcon />
        </Button>
      </Hint>
    </Card>
  );
};
