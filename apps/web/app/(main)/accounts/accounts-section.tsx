'use client';

import { useMemo, type ReactNode } from 'react';
import { accountOption, type AccountOption } from '@/lib/account-options';
import { AccountTileContext } from '@/components/account-tile';
import { Card } from '@/components/ui/card';
import { isSocialProvider, type PublicAccountItem } from '@/lib/providers/registry';
import { AccountIssues } from './account-issues';
import { AccountsFrame } from './accounts-frame';
import { accountKey, NetworkSlotContext } from './persona-network-slot';
import { PROVIDER_SECTIONS } from './provider-section-list';
import { WhopAccountsSection } from './whop-accounts-section';

const SHARED_TILE = { removeLabel: null };

export function AccountsSection({ accounts, connected }: { accounts: readonly AccountOption[]; connected: readonly PublicAccountItem[] }): ReactNode {
  const slot = useMemo(() => ({
    kind: 'shared' as const,
    accountIds: new Set(accounts.map((account) => accountKey(account.provider, account.id))),
  }), [accounts]);
  const present = new Set(accounts.map((account) => account.provider));
  const networkSections = PROVIDER_SECTIONS.filter(({ provider }) => isSocialProvider(provider) && present.has(provider));
  const liveSections = PROVIDER_SECTIONS.filter(({ provider }) => !isSocialProvider(provider));
  return (
    <AccountsFrame>
      <NetworkSlotContext.Provider value={slot}>
        <AccountTileContext.Provider value={SHARED_TILE}>
          <div className="space-y-6">
            <AccountIssues accounts={connected.filter((account) => slot.accountIds.has(accountKey(account.provider, accountOption(account).id)))} />
            {networkSections.length === 0 ? null : (
              <Card className="space-y-6">
                {networkSections.map(({ provider, Section }) => <Section key={provider} />)}
              </Card>
            )}
            {liveSections.map(({ provider, Section }) => (
              <Card key={provider} className="space-y-6">
                <Section />
              </Card>
            ))}
            <Card className="space-y-6">
              <WhopAccountsSection />
            </Card>
          </div>
        </AccountTileContext.Provider>
      </NetworkSlotContext.Provider>
    </AccountsFrame>
  );
}
