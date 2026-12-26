'use client';

import type { ReactNode } from 'react';
import type { AccountOption } from '@/lib/account-options';
import { AccountTileContext } from '@/components/account-tile';
import { Card } from '@/components/ui/card';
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
        <AccountTileContext.Provider value={{ removeLabel: null }}>
          <Card className="space-y-6">
            {sections.map(({ provider, Section }) => <Section key={provider} />)}
          </Card>
        </AccountTileContext.Provider>
      </NetworkSlotContext.Provider>
    </AccountsFrame>
  );
}
