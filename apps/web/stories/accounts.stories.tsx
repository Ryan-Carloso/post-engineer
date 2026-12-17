import type { Meta, StoryObj } from '@storybook/react-vite';

import { AccountTitle } from '@/app/(main)/account/account-title';
import { AccountsHeader } from '@/app/(main)/accounts/accounts-header';
import { LinkedinAccountCard } from '@/app/(main)/accounts/linkedin-account-card';
import { MetaRestrictedNotice } from '@/app/(main)/accounts/page';
import { ProviderAccountsSection } from '@/app/(main)/accounts/provider-accounts-section';
import AccountCard from '@/components/account-card';
import { ACCOUNT_PROVIDERS, type AccountProvider } from '@/lib/contracts/providers';

const meta = {
  title: 'Pages/Accounts',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

export const MetaNotice: StoryObj = {
  name: 'MetaRestrictedNotice',
  render: () => <MetaRestrictedNotice />,
};

export const Header: StoryObj = {
  name: 'AccountsHeader',
  render: () => <AccountsHeader />,
};

export const AccountTitleStory: StoryObj = {
  name: 'AccountTitle',
  render: () => <AccountTitle />,
};

type LinkedinCardArgs = { name: string; isOrganization: boolean; error: boolean };
export const LinkedinCard: StoryObj<LinkedinCardArgs> = {
  name: 'LinkedinAccountCard',
  args: { name: 'Minha Página', isOrganization: true, error: false },
  argTypes: {
    name: { control: 'text' },
    isOrganization: { control: 'boolean' },
    error: { control: 'boolean' },
  },
  render: ({ name, isOrganization, error }) => (
    <div style={{ maxWidth: 480 }}>
      <LinkedinAccountCard
        name={name}
        isOrganization={isOrganization}
        error={error}
        showDisconnect
        onDisconnect={() => undefined}
        onReconnect={() => undefined}
      />
    </div>
  ),
};

type AccountCardArgs = { name: string; type: AccountProvider; selected: boolean; error: boolean };
export const AccountCardStory: StoryObj<AccountCardArgs> = {
  name: 'AccountCard',
  args: { name: 'Meu Canal', type: 'youtube', selected: false, error: false },
  argTypes: {
    name: { control: 'text' },
    type: { control: 'select', options: [...ACCOUNT_PROVIDERS] },
    selected: { control: 'boolean' },
    error: { control: 'boolean' },
  },
  render: ({ name, type, selected, error }) => (
    <div style={{ maxWidth: 480 }}>
      <AccountCard
        type={type}
        name={name}
        selected={selected}
        error={error}
        showDisconnect
        onSelect={() => undefined}
        onDisconnect={() => undefined}
        onReconnect={() => undefined}
      />
    </div>
  ),
};

export const ProviderSection: StoryObj = {
  name: 'ProviderAccountsSection',
  render: () => (
    <ProviderAccountsSection
      provider="youtube"
      labelKey="accounts.youtubeLabel"
      descriptionKey="accounts.youtubeDescription"
      query={{
        data: {
          accounts: [
            { recordId: 'rec-1', providerAccountId: 'chan-1', accountName: 'Meu Canal', status: 'ok' },
            { recordId: 'rec-2', providerAccountId: 'chan-2', accountName: 'Canal reserva', status: 'error' },
          ],
        },
        isLoading: false,
        error: null,
        refetch: () => undefined,
      }}
      renderAccount={(account) => (
        <AccountCard key={account.recordId} type="youtube" name={account.accountName ?? account.providerAccountId} error={account.status === 'error'} />
      )}
      onConnect={() => undefined}
    />
  ),
};

export const ProviderSectionEmpty: StoryObj = {
  name: 'ProviderAccountsSection empty',
  render: () => (
    <ProviderAccountsSection
      provider="bluesky"
      labelKey="accounts.blueskyLabel"
      descriptionKey="accounts.blueskyDescription"
      query={{ data: { accounts: [] }, isLoading: false, error: null, refetch: () => undefined }}
      renderAccount={() => null}
      onConnect={() => undefined}
    />
  ),
};
