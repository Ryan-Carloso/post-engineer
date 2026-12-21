import { DIRECT_CONNECT_PROVIDERS, OAUTH_CONNECT_PROVIDERS, SOCIAL_PROVIDERS } from '@/lib/contracts/providers';
import type { DocPage } from '../types';

export const integrationsGuide: DocPage = {
  section: 'docs',
  slug: 'integrations',
  title: { en: 'Integrations' },
  description: {
    en: 'Every network Post Engineer publishes to, and how each account connects.',
  },
  updatedAt: '2026-12-21',
  contentHash: 'da526cbfbcb02b167906dde920606524ac181ef146f550bfc3a4ddef2b75a367',
  blocks: [
    {
      kind: 'paragraph',
      text: {
        en: 'Post Engineer publishes to seventeen networks. A persona only publishes to the accounts linked to it, and a post goes out to every linked account at its slot; Blogger publishes text posts, and Ghost and Dev.to publish articles from a text description and an image.',
      },
    },
    { kind: 'heading', level: 2, text: { en: 'Networks' } },
    { kind: 'providerList', providers: SOCIAL_PROVIDERS },
    { kind: 'heading', level: 2, text: { en: 'OAuth sign-in' } },
    {
      kind: 'paragraph',
      text: {
        en: 'Most networks connect with OAuth: sign in once in the app and the account stays linked until the token is revoked. Kick connects the same way, for live multistream destinations only.',
      },
    },
    { kind: 'providerList', providers: OAUTH_CONNECT_PROVIDERS },
    { kind: 'heading', level: 2, text: { en: 'Direct connect' } },
    {
      kind: 'paragraph',
      text: {
        en: 'Seven networks connect directly, with credentials instead of OAuth.',
      },
    },
    { kind: 'providerList', providers: DIRECT_CONNECT_PROVIDERS },
  ],
};
