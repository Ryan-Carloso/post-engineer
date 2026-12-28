import type { DocPage } from '../types';
import { BETA_SEATS, betaMonthlyPostLimitLabel } from '@/lib/beta-limits';

export const helpIndex: DocPage = {
  section: 'help',
  slug: null,
  title: { pt: 'Ajuda', en: 'Help' },
  description: {
    pt: 'Guias para usar o Post Engineer: primeiros passos e contas conectadas.',
    en: 'Guides for using Post Engineer: first steps and connected accounts.',
  },
  updatedAt: '2026-12-28',
  contentHash: '2b3d0827087b7664e53794479a1d3e41f783016df240dfdfae41be6022bf08d2',
  blocks: [
    {
      kind: 'paragraph',
      text: {
        pt: `Estes guias explicam como usar o Post Engineer: criar sua persona, enviar sua mídia e ligar suas contas para publicar. O beta é grátis: as ${BETA_SEATS} primeiras contas entram no cadastro, com até ${betaMonthlyPostLimitLabel()} posts por mês; depois disso, peça uma vaga no grupo WhatsApp.`,
        en: `These guides explain how to use Post Engineer: create your persona, upload your media and connect your accounts to publish. The beta is free: the first ${BETA_SEATS} accounts get in at signup, with up to ${betaMonthlyPostLimitLabel()} posts per month; after that, ask for a seat in the WhatsApp group.`,
      },
    },
    {
      kind: 'link',
      href: { pt: '/help/primeiros-passos', en: '/en/help/primeiros-passos' },
      text: { pt: 'Primeiros passos', en: 'First steps' },
    },
    {
      kind: 'link',
      href: { pt: '/help/conectar-contas', en: '/en/help/conectar-contas' },
      text: { pt: 'Conectar contas', en: 'Connect accounts' },
    },
    {
      kind: 'link',
      href: { pt: '/en/help', en: '/help' },
      text: { pt: 'English version', en: 'Versão em português' },
    },
  ],
};
