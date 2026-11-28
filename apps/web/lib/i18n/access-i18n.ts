import { BETA_SEATS } from '@/lib/beta-limits';

export const accessStrings = {
  en: {
    access: {
      inactiveTitle: 'Your subscription is inactive',
      inactiveText:
        'Scheduling and publishing are paused because the subscription that covered this account is not active. Your posts, metrics, personas and prompts stay available. Contact us on WhatsApp to reactivate it.',
      contactCta: 'Contact us on WhatsApp',
      discordCta: 'Join the Discord',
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
      inactiveTitle: 'Sua assinatura está inativa',
      inactiveText:
        'Agendar e publicar estão pausados porque a assinatura que cobria esta conta não está ativa. Seus posts, métricas, personas e prompts continuam disponíveis. Fale com a gente no WhatsApp para reativar.',
      contactCta: 'Fale com a gente no WhatsApp',
      discordCta: 'Entrar no Discord',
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
