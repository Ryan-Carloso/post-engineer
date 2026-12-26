'use client';

import { createContext } from 'react';
import type { AccountOption } from '@/lib/account-options';
import type { PersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import type { SocialProvider } from '@/lib/providers/registry';

export interface PersonaNetworkSlot {
  kind: 'persona';
  view: 'accounts' | 'connect';
  personaName: string;
  accounts: PersonaDefaultAccounts;
  unassigned: readonly AccountOption[];
  canUnbind: boolean;
  waitingFor: SocialProvider | null;
  onBind: (provider: SocialProvider, accountId: string) => void;
  onUnbind: (provider: SocialProvider, accountId: string) => void;
  onConnect: (provider: SocialProvider) => void;
}

interface SharedNetworkSlot {
  kind: 'shared';
  accountIds: ReadonlySet<string>;
}

export const NetworkSlotContext = createContext<PersonaNetworkSlot | SharedNetworkSlot | null>(null);

export function accountKey(provider: string, accountId: string): string {
  return `${provider}:${accountId}`;
}
