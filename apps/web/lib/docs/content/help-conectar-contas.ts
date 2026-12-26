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
  updatedAt: '2026-12-25',
  contentHash: '6cc2fd6f703f3a9ab0b4038c4f5f417e54d5df9e87f8dbec27a74d4326531af2',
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
        pt: 'Ligue cada conta em Canais. Se um token expirar, desligue a conta e ligue de novo.',
        en: 'Connect each account on Channels. If a token expires, disconnect the account and connect it again.',
      },
    },
    {
      kind: 'paragraph',
      text: {
        pt: 'O Hashnode exige os dois: um Personal Access Token e a escolha de uma publicação com plano Hashnode Pro ativo. Só publicações Pro aparecem na lista de seleção; sem publicação escolhida, a conta não fica ligada e não publica. O Dev.to liga com uma chave de API pessoal (Dev.to Settings → Extensions), colada em Canais.',
        en: 'Hashnode requires both a Personal Access Token and a publication choice, and the publication needs an active Hashnode Pro plan. Only Pro publications appear in the selection list; without a publication the account is not connected and cannot publish. Dev.to connects with a personal API key (Dev.to Settings → Extensions), pasted on Channels.',
      },
    },
    {
      kind: 'paragraph',
      text: {
        pt: 'O Mastodon liga por instância em Canais: informe o host da sua instância e autorize o Post Engineer nela.',
        en: 'Mastodon connects per instance on Channels: enter your instance host and authorize Post Engineer there.',
      },
    },
  ],
};
