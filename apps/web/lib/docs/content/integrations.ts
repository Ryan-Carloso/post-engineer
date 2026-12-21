import { DIRECT_CONNECT_PROVIDERS, OAUTH_CONNECT_PROVIDERS, SOCIAL_PROVIDERS, WEB_ONLY_CONNECT_PROVIDERS } from '@/lib/contracts/providers';
import type { DocPage } from '../types';

export const integrationsGuide: DocPage = {
  section: 'docs',
  slug: 'integrations',
  title: { en: 'Integrations' },
  description: {
    en: 'Every network Post Engineer publishes to, and how each account connects.',
  },
  updatedAt: '2026-12-21',
  contentHash: 'd5393c801632c76f6ebb79fe64f095b8133cc407924aea5165c9db1bc5e90175',
  blocks: [
    {
      kind: 'paragraph',
      text: {
        en: 'Post Engineer publishes to seventeen networks. A persona only publishes to the accounts linked to it, and a post goes out to every linked account at its slot.',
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
    { kind: 'heading', level: 2, text: { en: 'Web-only connect' } },
    {
      kind: 'paragraph',
      text: {
        en: 'Mastodon connects per instance in the web app: enter your instance host on the Accounts tab and authorize Post Engineer there. Hashnode connects directly with a Personal Access Token and a publication choice, and the publication needs an active Hashnode Pro plan.',
      },
    },
    { kind: 'providerList', providers: WEB_ONLY_CONNECT_PROVIDERS },
  ],
};
