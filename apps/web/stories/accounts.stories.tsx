import type { Meta, StoryObj } from '@storybook/react-vite';

import { PageHeader } from '@/components/ui/page-header';
import { AccountsHeader } from '@/app/(main)/accounts/accounts-header';
import AccountCard from '@/components/account-card';
import { ACCOUNT_PROVIDERS, type AccountProvider } from '@/lib/contracts/providers';

const meta = {
  title: 'Pages/Accounts',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

export const Header: StoryObj = {
  name: 'AccountsHeader',
  render: () => <AccountsHeader />,
};

export const AccountTitleStory: StoryObj = {
  name: 'PageHeader simple (account)',
  render: () => <PageHeader variant="simple" title="Conta" description="Dados da sua conta." />,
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
