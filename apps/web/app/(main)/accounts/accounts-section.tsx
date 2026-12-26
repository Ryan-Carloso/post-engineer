'use client';

import type { ReactNode } from 'react';
import type { AccountOption } from '@/lib/account-options';
import { isSocialProvider } from '@/lib/providers/registry';
import { AccountsFrame } from './accounts-frame';
import { accountKey, NetworkSlotContext } from './persona-network-slot';
import { PROVIDER_SECTIONS } from './provider-section-list';

export function AccountsSection({ accounts }: { accounts: readonly AccountOption[] }): ReactNode {
  const accountIds = new Set(accounts.map((account) => accountKey(account.provider, account.id)));
  const present = new Set(accounts.map((account) => account.provider));
  const sections = PROVIDER_SECTIONS.filter(({ provider }) => present.has(provider) || !isSocialProvider(provider));
  return (
    <AccountsFrame>
      <NetworkSlotContext.Provider value={{ kind: 'shared', accountIds }}>
        <div className="grid grid-cols-1 items-start gap-x-6 gap-y-8 md:grid-cols-2">
          {sections.map(({ provider, Section }) => <Section key={provider} />)}
        </div>
      </NetworkSlotContext.Provider>
    </AccountsFrame>
  );
}
