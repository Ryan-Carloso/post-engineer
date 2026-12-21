import {
  DIRECT_CONNECT_PROVIDERS,
  OAUTH_CONNECT_PROVIDERS,
  SOCIAL_PROVIDERS,
} from '@/lib/contracts/providers';
import type { DocPage } from '../types';

export const integrationsGuide: DocPage = {
  section: 'docs',
  slug: 'integrations',
  title: { en: 'Integrations' },
  description: {
    en: 'Every network Post Engineer publishes to, and how each account connects.',
  },
  updatedAt: '2026-12-20',
  contentHash: '5c56c6df4555d35f599d51c90866fe78bd116dcac2d8aba65ee124299af13c60',
  blocks: [
    {
      kind: 'paragraph',
      text: {
        en: 'Post Engineer publishes to fourteen networks. A persona only publishes to the accounts linked to it, and a post goes out to every linked account at its slot.',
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
        en: 'Six networks connect directly, with credentials instead of OAuth.',
      },
    },
    { kind: 'providerList', providers: DIRECT_CONNECT_PROVIDERS },
  ],
};
