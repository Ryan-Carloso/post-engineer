import type { Meta, StoryObj } from '@storybook/react-vite';

import { PublicFrame } from '@/components/ui/public-frame';
import { PUBLIC_PROVIDERS } from '@/lib/contracts/providers';
import DocArticle from '@/components/ui/doc-article';
import { docsIndex } from '@/lib/docs/content/docs-index';
import { helpIndex } from '@/lib/docs/content/help-index';
import type { DocPage } from '@/lib/docs/types';

const meta = {
  title: 'Pages/Docs e Help',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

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
export const Article: StoryObj<ArticleArgs> = {
  name: 'DocArticle all blocks',
  args: { locale: 'pt' },
  argTypes: { locale: { control: 'select', options: ['pt', 'en'] } },
  render: ({ locale }) => (
    <div style={{ maxWidth: 768 }}>
      <DocArticle page={ALL_BLOCKS} locale={locale} />
    </div>
  ),
};

export const DocsIndex: StoryObj = {
  name: 'Docs index real',
  render: () => (
    <div style={{ maxWidth: 768 }}>
      <DocArticle page={docsIndex} locale="en" />
    </div>
  ),
};

export const HelpIndex: StoryObj = {
  name: 'Help index real',
  render: () => (
    <div style={{ maxWidth: 768 }}>
      <DocArticle page={helpIndex} locale="pt" />
    </div>
  ),
};

export const Frame: StoryObj = {
  name: 'PublicFrame (docs)',
  parameters: { layout: 'fullscreen' },
  render: () => (
    <PublicFrame>
      <p className="text-sm text-ink-soft">Conteúdo dentro do frame compartilhado de docs e help.</p>
    </PublicFrame>
  ),
};
