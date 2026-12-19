import type { Meta, StoryObj } from '@storybook/react-vite';

import AccountCard from '@/components/account-card';
import { CalendarLoadingBar } from '@/components/calendar-loading-bar';
import PersonaAvatar from '@/components/persona-avatar';
import { ProviderBrandIcon } from '@/components/provider-brand-icon';
import { ProviderIcon } from '@/components/provider-icon';
import SiteFooter from '@/components/site-footer';
import ThemeSwitcher from '@/components/theme-switcher';
import { BackToPosts } from '@/components/ui/back-to-posts';
import DocArticle from '@/components/ui/doc-article';
import { LocaleSwitcher } from '@/components/ui/locale-switcher';
import { ACCOUNT_PROVIDERS, PUBLIC_PROVIDERS, SOCIAL_PROVIDERS, type AccountProvider } from '@/lib/contracts/providers';
import type { DocPage } from '@/lib/docs/types';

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

export const LocaleSwitcherStory: StoryObj = {
  name: 'LocaleSwitcher',
  render: () => <LocaleSwitcher />,
};

export const BackToPostsStory: StoryObj = {
  name: 'BackToPosts',
  render: () => <BackToPosts label="Voltar para posts" />,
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

const ALL_BLOCKS: DocPage = {
  section: 'docs',
  slug: 'exemplo',
  title: { pt: 'Título localizado', en: 'Localized title' },
  description: { pt: 'Descrição localizada.', en: 'Localized description.' },
  updatedAt: '2026-12-17',
  contentHash: 'demo',
  blocks: [
    { kind: 'heading', level: 2, text: { pt: 'Seção dois', en: 'Section two' } },
    { kind: 'paragraph', text: { pt: 'Parágrafo em português.', en: 'Paragraph in English.' } },
    { kind: 'heading', level: 3, text: { en: 'Section three' } },
    { kind: 'list', items: [{ en: 'First item' }, { pt: 'Segundo item', en: 'Second item' }] },
    { kind: 'code', language: 'bash', code: 'pnpm storybook:web' },
    { kind: 'link', href: { en: '/docs/mcp' }, text: { en: 'Internal link' } },
    { kind: 'link', href: { en: 'https://example.com/docs' }, text: { en: 'External link' } },
    { kind: 'providerList', providers: PUBLIC_PROVIDERS },
    { kind: 'toolList' },
  ],
};

type ArticleArgs = { locale: 'pt' | 'en' };
export const DocArticleStory: StoryObj<ArticleArgs> = {
  name: 'DocArticle',
  args: { locale: 'pt' },
  argTypes: { locale: { control: 'select', options: ['pt', 'en'] } },
  render: ({ locale }) => (
    <div style={{ maxWidth: 768 }}>
      <DocArticle page={ALL_BLOCKS} locale={locale} />
    </div>
  ),
};
