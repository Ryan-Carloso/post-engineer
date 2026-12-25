'use client';

import type { ReactNode } from 'react';
import SocialAccountsSection from '@/components/ui/social-accounts-section';
import type { AccountProvider } from '@/lib/contracts/providers';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { connectedLabel, errorLabel, useDisconnectFlow } from './accounts-section-helpers';

export interface AccountListQuery<Account> {
  data?: { accounts: Account[] };
  isLoading: boolean;
  error: { message: string } | null;
  refetch: () => unknown;
}

export interface StoredNameAccount {
  recordId: string;
  providerAccountId: string;
  accountName?: string | null;
}

function hasStoredName(account: StoredNameAccount): boolean {
  return account.accountName !== null && account.accountName !== undefined && account.accountName !== '';
}

export function storedName(account: StoredNameAccount): string {
  const name = account.accountName;
  return name !== null && name !== undefined && name !== '' ? name : account.providerAccountId;
}

export function storedLabelOrigin(account: StoredNameAccount): 'stored' | 'provider_id' {
  return hasStoredName(account) ? 'stored' : 'provider_id';
}

interface ProviderAccountsSectionProps<Account> {
  provider: AccountProvider;
  icon: ReactNode;
  labelKey: TranslationKey;
  descriptionKey: TranslationKey;
  query: AccountListQuery<Account>;
  renderAccount: (account: Account, onDisconnect: (providerAccountId: string, label: string) => void) => ReactNode;
  onConnect: () => void;
  connectError?: string | null;
  connectDisabled?: boolean;
  unavailableMessage?: string | null;
  dialog?: ReactNode;
}

export function ProviderAccountsSection<Account extends { status?: string }>({
  provider,
  icon,
  labelKey,
  descriptionKey,
  query,
  renderAccount,
  onConnect,
  connectError = null,
  connectDisabled = false,
  unavailableMessage = null,
  dialog = null,
}: ProviderAccountsSectionProps<Account>): ReactNode {
  const { t } = useI18n();
  const flow = useDisconnectFlow(provider);
  const accounts = query.data?.accounts ?? [];
  const errorCount = accounts.filter((account) => account.status === 'error').length;
  return (
    <SocialAccountsSection
      icon={icon}
      label={t(labelKey)}
      description={t(descriptionKey)}
      connectedLabel={connectedLabel(t, accounts.length)}
      errorLabel={errorCount > 0 ? errorLabel(t, errorCount) : null}
      count={accounts.length}
      accounts={accounts.map((account) => renderAccount(account, flow.onDisconnect))}
      isLoading={query.isLoading}
      loadError={query.error ? t('accounts.loadError') : null}
      connectLabel={t(accounts.length > 0 ? 'accounts.connectAnother' : 'accounts.connectFirst')}
      connectError={connectError}
      disconnectError={flow.disconnectError}
      connectDisabled={connectDisabled}
      unavailableMessage={unavailableMessage}
      loadingLabel={t('accounts.loading')}
      retryLabel={t('accounts.tryAgain')}
      onConnect={onConnect}
      onRetry={() => void query.refetch()}
      dialog={<>{flow.dialog}{dialog}</>}
    />
  );
}
