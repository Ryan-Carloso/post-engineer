import type { Meta, StoryObj } from '@storybook/react-vite';

import { OAuthConsentCard } from '@/app/oauth/consent/consent-card';
import LegalPage from '@/components/legal-page';

const meta = {
  title: 'Pages/Legal e Consent',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

type ConsentArgs = { displayName: string; email: string; scopeCount: number };
export const Consent: StoryObj<ConsentArgs> = {
  name: 'OAuthConsentCard',
  parameters: { layout: 'fullscreen' },
  args: { displayName: 'Meu App', email: 'voce@exemplo.com', scopeCount: 2 },
  argTypes: {
    displayName: { control: 'text' },
    email: { control: 'text' },
    scopeCount: { control: { type: 'number', min: 0, max: 4, step: 1 } },
  },
  render: ({ displayName, email, scopeCount }) => (
    <OAuthConsentCard
      token="token-de-exemplo"
      displayName={displayName}
      email={email}
      scopes={['personas:read', 'posts:publish', 'posts:schedule', 'accounts:read'].slice(0, scopeCount)}
    />
  ),
};

export const Privacy: StoryObj = {
  name: 'Privacy (LegalPage)',
  parameters: { layout: 'fullscreen' },
  render: () => <LegalPage titleKey="legal.privacyTitle" updatedKey="legal.privacyUpdated" bodyKey="legal.privacyBody" />,
};

export const Terms: StoryObj = {
  name: 'Terms (LegalPage)',
  parameters: { layout: 'fullscreen' },
  render: () => <LegalPage titleKey="legal.termsTitle" updatedKey="legal.termsUpdated" bodyKey="legal.termsBody" />,
};
