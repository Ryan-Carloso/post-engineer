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
  updatedAt: '2026-12-24',
  contentHash: 'bae44341b596dbb1d5af8a3a52a97d52195bacc168714a7f807fc2a06e80de35',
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
  ],
};
