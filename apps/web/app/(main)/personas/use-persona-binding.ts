'use client';

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { PersonaRecord } from '@/lib/api';
import { accountOption } from '@/lib/account-options';
import { useI18n } from '@/lib/i18n/provider';
import {
  emptyPersonaDefaultAccounts,
  prunePublishingAccounts,
  type PersonaDefaultAccounts,
} from '@/lib/persona-publishing-accounts';
import type { PublicAccountItem, SocialProvider } from '@/lib/providers/registry';
import { savePublishingAccounts } from '../persona/persona-publishing-accounts-binding';

const PERSONA_LIST_KEY = ['persona-list'];
const BINDING_MUTATION_KEY = ['persona-binding'];

interface BindingChange {
  provider: SocialProvider;
  accountId: string;
  bound: boolean;
}

export function changeBinding(accounts: PersonaDefaultAccounts, { provider, accountId, bound }: BindingChange): PersonaDefaultAccounts {
  const others = accounts[provider].filter((id) => id !== accountId);
  return { ...accounts, [provider]: bound ? [...others, accountId] : others };
}

export function connectedBinding(accounts: PersonaDefaultAccounts, connected: readonly PublicAccountItem[]): PersonaDefaultAccounts {
  const ids = emptyPersonaDefaultAccounts();
  for (const account of connected) {
    if (account.provider !== 'kick') ids[account.provider].push(accountOption(account).id);
  }
  return prunePublishingAccounts(accounts, ids);
}

function applyChange(queryClient: QueryClient, personaId: string, change: BindingChange): void {
  queryClient.setQueryData<PersonaRecord[]>(PERSONA_LIST_KEY, (personas) => personas?.map((persona) => (
    persona.id === personaId
      ? { ...persona, boundAccounts: changeBinding(persona.boundAccounts ?? emptyPersonaDefaultAccounts(), change) }
      : persona
  )));
}

function currentBinding(queryClient: QueryClient, personaId: string): PersonaDefaultAccounts {
  const persona = queryClient.getQueryData<PersonaRecord[]>(PERSONA_LIST_KEY)?.find(({ id }) => id === personaId);
  const connected = queryClient.getQueryData<{ accounts: PublicAccountItem[] }>(['social-accounts']);
  if (persona?.boundAccounts === undefined || connected === undefined) {
    throw new Error('Persona binding changed before the persona and its accounts were loaded.');
  }
  return connectedBinding(persona.boundAccounts, connected.accounts);
}

export function usePersonaBinding(personaId: string) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: BINDING_MUTATION_KEY,
    scope: { id: `persona-binding-${personaId}` },
    mutationFn: async (_change: BindingChange) => {
      await savePublishingAccounts(personaId, currentBinding(queryClient, personaId), t('persona.publishingAccountsSaveError'));
    },
    onMutate: async (change) => {
      await queryClient.cancelQueries({ queryKey: PERSONA_LIST_KEY });
      applyChange(queryClient, personaId, change);
    },
    onError: (_error, change) => applyChange(queryClient, personaId, { ...change, bound: !change.bound }),
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey: BINDING_MUTATION_KEY }) === 1) {
        void queryClient.invalidateQueries({ queryKey: PERSONA_LIST_KEY });
      }
    },
  });
}
