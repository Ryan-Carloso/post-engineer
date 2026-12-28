import { SOCIAL_PROVIDERS } from '@/lib/contracts/providers';
import type { DocPage } from '../types';

export const helpConnectAccounts: DocPage = {
  section: 'help',
  slug: 'conectar-contas',
  title: { pt: 'Conectar contas', en: 'Connect accounts' },
  description: {
    pt: 'Ligue suas contas sociais para publicar vídeos nelas automaticamente.',
    en: 'Connect your social accounts to publish videos to them automatically.',
  },
  updatedAt: '2026-12-28',
  contentHash: 'cc98d42cbf528695a2e3a69c3ac9817420624108b693485316a335aa5be0b4ff',
  blocks: [
    {
      kind: 'paragraph',
      text: {
        pt: 'O Post Engineer publica nas contas ligadas à sua persona. Sem nenhuma conta ligada, não há onde publicar: a publicação falha em vez de sair em todas as contas.',
        en: 'Post Engineer publishes to the accounts linked to your persona. With no account linked, there is nowhere to publish: publishing fails instead of going out to every account.',
      },
    },
    { kind: 'heading', level: 2, text: { pt: 'Redes', en: 'Networks' } },
    { kind: 'providerList', providers: SOCIAL_PROVIDERS },
    {
      kind: 'paragraph',
      text: {
        pt: 'Ligue cada conta na aba Contas. Se um token expirar, desligue a conta e ligue de novo.',
        en: 'Connect each account on the Accounts tab. If a token expires, disconnect the account and connect it again.',
      },
    },
    {
      kind: 'paragraph',
      text: {
        pt: 'O Hashnode exige os dois: um Personal Access Token e a escolha de uma publicação com plano Hashnode Pro ativo. Só publicações Pro aparecem na lista de seleção; sem publicação escolhida, a conta não fica ligada e não publica. O Dev.to liga com uma chave de API pessoal (Dev.to Settings → Extensions), colada na aba Contas.',
        en: 'Hashnode requires both a Personal Access Token and a publication choice, and the publication needs an active Hashnode Pro plan. Only Pro publications appear in the selection list; without a publication the account is not connected and cannot publish. Dev.to connects with a personal API key (Dev.to Settings → Extensions), pasted on the Accounts tab.',
      },
    },
    {
      kind: 'paragraph',
      text: {
        pt: 'O Mastodon liga por instância na aba Contas: informe o host da sua instância e autorize o Post Engineer nela.',
        en: 'Mastodon connects per instance on the Accounts tab: enter your instance host and authorize Post Engineer there.',
      },
    },
    {
      kind: 'link',
      href: { pt: '/en/help/conectar-contas', en: '/help/conectar-contas' },
      text: { pt: 'English version', en: 'Versão em português' },
    },
  ],
};
