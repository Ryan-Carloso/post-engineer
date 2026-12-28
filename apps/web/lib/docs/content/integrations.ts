import { DIRECT_CONNECT_PROVIDERS, LIVE_PROVIDERS, OAUTH_CONNECT_PROVIDERS, SOCIAL_PROVIDERS, WEB_ONLY_CONNECT_PROVIDERS } from '@/lib/contracts/providers';
import type { DocPage } from '../types';

const OAUTH_PUBLISHING_PROVIDERS = OAUTH_CONNECT_PROVIDERS.filter((provider) => (SOCIAL_PROVIDERS as readonly string[]).includes(provider));
const LIVE_ONLY_PROVIDERS = LIVE_PROVIDERS.filter((provider) => !(SOCIAL_PROVIDERS as readonly string[]).includes(provider));

export const integrationsGuide: DocPage = {
  section: 'docs',
  slug: 'integrations',
  title: { en: 'Integrations' },
  description: {
    en: 'Every network Post Engineer publishes to, and how each account connects.',
  },
  updatedAt: '2026-12-28',
  contentHash: 'c791ab597509174f40e30697003f9f59e4f7a575110ff3949b6781e79ae44440',
  blocks: [
    {
      kind: 'paragraph',
      text: {
        en: 'Post Engineer publishes to seventeen networks. Instagram, Threads and Facebook are not self-serve yet: Meta has not approved this site for production, so those accounts are enabled manually. A persona only publishes to the accounts linked to it, and a post goes out to every linked account at its slot; Blogger publishes text posts, and Ghost, Dev.to and Hashnode publish articles from a text description and an image.',
      },
    },
    { kind: 'heading', level: 2, text: { en: 'Networks' } },
    { kind: 'providerList', providers: SOCIAL_PROVIDERS },
    { kind: 'heading', level: 2, text: { en: 'OAuth sign-in' } },
    {
      kind: 'paragraph',
      text: {
        en: 'Most networks connect with OAuth: sign in once in the app and the account stays linked until the token is revoked.',
      },
    },
    { kind: 'providerList', providers: OAUTH_PUBLISHING_PROVIDERS },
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
        en: 'Mastodon connects per instance in the web app: enter your instance host on the Accounts tab and authorize Post Engineer there. Dev.to connects directly with a personal API key. Hashnode connects directly with both a Personal Access Token and a publication choice, and the publication needs an active Hashnode Pro plan; without a publication the account is not connected and cannot publish.',
      },
    },
    { kind: 'providerList', providers: WEB_ONLY_CONNECT_PROVIDERS },
    { kind: 'heading', level: 2, text: { en: 'Live destinations' } },
    {
      kind: 'paragraph',
      text: {
        en: 'Kick is not a publishing network. It connects with OAuth as a destination for live multistreams only, alongside YouTube and Facebook, which are already in the networks list above.',
      },
    },
    { kind: 'providerList', providers: LIVE_ONLY_PROVIDERS },
  ],
};
