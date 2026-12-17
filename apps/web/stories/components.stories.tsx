import type { Meta, StoryObj } from '@storybook/react-vite';

import { CalendarLoadingBar } from '@/components/calendar-loading-bar';
import { NotFoundView } from '@/components/not-found-view';
import PersonaAvatar from '@/components/persona-avatar';
import { ProviderBrandIcon } from '@/components/provider-brand-icon';
import { ProviderIcon } from '@/components/provider-icon';
import SiteFooter from '@/components/site-footer';
import ThemeSwitcher from '@/components/theme-switcher';
import { PUBLIC_PROVIDERS } from '@/lib/contracts/providers';
import { SOCIAL_PROVIDERS } from '@/lib/contracts/providers';

const meta = {
  title: 'Components',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

export const ProviderIcons: StoryObj = {
  name: 'ProviderIcon (catálogo)',
  render: () => (
    <div className="flex flex-wrap gap-4">
      {SOCIAL_PROVIDERS.map((provider) => (
        <div key={provider} className="flex flex-col items-center gap-1">
          <ProviderIcon provider={provider} />
          <span className="text-[10px] text-muted-text">{provider}</span>
        </div>
      ))}
    </div>
  ),
};

export const ProviderBrandIcons: StoryObj = {
  name: 'ProviderBrandIcon (públicos)',
  render: () => (
    <div className="flex flex-wrap gap-4">
      {PUBLIC_PROVIDERS.map((provider) => (
        <div key={provider} className="flex flex-col items-center gap-1">
          <ProviderBrandIcon provider={provider} />
          <span className="text-[10px] text-muted-text">{provider}</span>
        </div>
      ))}
    </div>
  ),
};

type PersonaAvatarArgs = { name: string; size: number };
export const PersonaAvatarStory: StoryObj<PersonaAvatarArgs> = {
  name: 'PersonaAvatar',
  args: { name: 'Ana Criadora', size: 48 },
  argTypes: {
    name: { control: 'text' },
    size: { control: { type: 'number', min: 24, max: 120, step: 4 } },
  },
  render: ({ name, size }) => (
    <div className="flex items-end gap-3">
      <PersonaAvatar name={name} size={size} />
      <PersonaAvatar name={name} size={32} />
      <PersonaAvatar name="" size={32} />
    </div>
  ),
};

export const CalendarLoadingBarStory: StoryObj = {
  name: 'CalendarLoadingBar',
  render: () => <CalendarLoadingBar />,
};

export const ThemeSwitcherStory: StoryObj = {
  name: 'ThemeSwitcher',
  render: () => <ThemeSwitcher />,
};

export const SiteFooterStory: StoryObj = {
  name: 'SiteFooter',
  parameters: { layout: 'fullscreen' },
  render: () => <SiteFooter />,
};

type NotFoundArgs = { signedIn: boolean };
export const NotFoundStory: StoryObj<NotFoundArgs> = {
  name: 'NotFoundView',
  args: { signedIn: false },
  argTypes: { signedIn: { control: 'boolean' } },
  render: ({ signedIn }) => <NotFoundView signedIn={signedIn} />,
};
