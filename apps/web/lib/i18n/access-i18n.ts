import { BETA_SEATS } from '@/lib/beta-limits';

export const accessStrings = {
  en: {
    access: {
      usageBadge: 'Free beta',
      usageCount: '{published} of {limit} posts this month',
      usageResets: 'Resets on {date}',
      usageLimitReached: 'Monthly limit reached. Publishing reopens on {date}.',
      usageProgressLabel: 'Posts published this month',
      betaFullBadge: 'Beta full',
      betaFullText: `All ${BETA_SEATS} beta seats are taken. Join the Discord to get the next free seat.`,
      communityQuestions: 'Questions? Talk to us',
      communityWhatsapp: 'WhatsApp',
      communityDiscord: 'Discord',
      communityStar: 'Star on GitHub',
    },
  },
  pt: {
    access: {
      usageBadge: 'Beta grátis',
      usageCount: '{published} de {limit} posts este mês',
      usageResets: 'Renova em {date}',
      usageLimitReached: 'Limite do mês atingido. Publicar volta em {date}',
      usageProgressLabel: 'Posts publicados este mês',
      betaFullBadge: 'Beta lotado',
      betaFullText: `As ${BETA_SEATS} vagas do beta estão ocupadas. Entre no Discord para pegar a próxima vaga grátis.`,
      communityQuestions: 'Dúvidas? Fale com a gente',
      communityWhatsapp: 'WhatsApp',
      communityDiscord: 'Discord',
      communityStar: 'Dar estrela no GitHub',
    },
  },
};
