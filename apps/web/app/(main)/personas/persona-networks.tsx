'use client';

import { useEffect, useMemo, type ReactNode } from 'react';
import { ACCOUNT_GRID_CLASS } from '@/components/account-tile';
import { accountOption, type AccountOption } from '@/lib/account-options';
import { useI18n } from '@/lib/i18n/provider';
import { totalBoundAccounts, type PersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import { isSocialProvider, type PublicAccountItem, type SocialProvider } from '@/lib/providers/registry';
import { AccountIssues } from '../accounts/account-issues';
import { NetworkSlotContext, type PersonaNetworkSlot } from '../accounts/persona-network-slot';
import { PROVIDER_SECTIONS } from '../accounts/provider-section-list';

export interface PendingConnection {
  ownerId: string;
  provider: SocialProvider;
  knownIds: readonly string[];
}

export interface ChannelAccounts {
  connected: readonly PublicAccountItem[];
  unassigned: readonly AccountOption[];
  pending: PendingConnection | null;
  setPending: (pending: PendingConnection | null) => void;
}

function accountIdsOf(connected: readonly PublicAccountItem[], provider: SocialProvider): string[] {
  return connected.filter((account) => account.provider === provider).map((account) => accountOption(account).id);
}

export function PersonaNetworks({ ownerId, name, accounts, channels, keepOne, onBind, onUnbind }: {
  ownerId: string;
  name: string;
  accounts: PersonaDefaultAccounts;
  channels: ChannelAccounts;
  keepOne: boolean;
  onBind: (provider: SocialProvider, accountId: string) => void;
  onUnbind: (provider: SocialProvider, accountId: string) => void;
}): ReactNode {
  const { t } = useI18n();
  const { connected, unassigned, pending, setPending } = channels;
  const own = pending?.ownerId === ownerId ? pending : null;

  useEffect(() => {
    if (own === null) return;
    const fresh = accountIdsOf(connected, own.provider).filter((id) => !own.knownIds.includes(id));
    if (fresh.length === 0) return;
    setPending(null);
    if (fresh.length === 1) onBind(own.provider, fresh[0]);
  }, [own, connected, setPending, onBind]);

  const networks = PROVIDER_SECTIONS.flatMap(({ provider, Section }) => (
    isSocialProvider(provider) ? [{ provider, Section, bound: accounts[provider].length > 0 }] : []
  ));
  const boundNetworks = networks.filter(({ bound }) => bound);
  const missingNetworks = networks.filter(({ bound }) => !bound);
  const boundAccounts = connected.filter((account) => (
    isSocialProvider(account.provider) && accounts[account.provider].includes(accountOption(account).id)
  ));
  const canUnbind = !keepOne || totalBoundAccounts(accounts) > 1;
  const waitingFor = own === null ? null : own.provider;
  const accountsSlot = useMemo<PersonaNetworkSlot>(() => ({
    kind: 'persona',
    view: 'accounts',
    personaName: name,
    accounts,
    unassigned,
    canUnbind,
    waitingFor,
    onBind,
    onUnbind,
    onConnect: (provider) => setPending({ ownerId, provider, knownIds: accountIdsOf(connected, provider) }),
  }), [name, accounts, unassigned, canUnbind, waitingFor, onBind, onUnbind, setPending, ownerId, connected]);
  const connectSlot = useMemo<PersonaNetworkSlot>(() => ({ ...accountsSlot, view: 'connect' }), [accountsSlot]);

  return (
    <>
      <AccountIssues accounts={boundAccounts} />
      {boundNetworks.length === 0 ? null : (
        <NetworkSlotContext.Provider value={accountsSlot}>
          <div className={ACCOUNT_GRID_CLASS} data-testid="persona-networks">
            {boundNetworks.map(({ provider, Section }) => <Section key={provider} />)}
          </div>
        </NetworkSlotContext.Provider>
      )}
      {missingNetworks.length === 0 ? null : (
        <div className="space-y-2.5">
          <h3 className="text-sm font-semibold text-ink">
            {missingNetworks.length === 1 ? t('personas.missingNetwork') : t('personas.missingNetworks', { count: missingNetworks.length })}
          </h3>
          <NetworkSlotContext.Provider value={connectSlot}>
            <div className="flex flex-wrap items-center gap-2" data-testid="persona-missing-networks">
              {missingNetworks.map(({ provider, Section }) => <Section key={provider} />)}
            </div>
          </NetworkSlotContext.Provider>
        </div>
      )}
    </>
  );
}
