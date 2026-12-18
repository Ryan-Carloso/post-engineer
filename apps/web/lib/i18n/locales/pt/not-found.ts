import { BETA_SEATS } from '@/lib/beta-limits';
const AGENT_PROMPT_URL = 'https://post-engineer.com/llms.txt';
const AGENT_PROMPT_COMMAND = 'npx -y post-engineer-mcp@latest';

export const notFoundStrings = {
  notFound: {
    title: 'Esse link não existe. O Post Engineer, sim.',
    description:
      'A página pode ter mudado ou o endereço está errado. Aqui você agenda e publica os vídeos e imagens que fez em outra ferramenta.',
    descriptionSignedIn:
      'A página pode ter mudado ou o endereço está errado. Volte para o painel.',
    createAccount: 'Criar conta grátis',
    howItWorks: 'Ver como funciona',
    goToDashboard: 'Ir para o painel',
    viewDocs: 'Ver documentação',
    betaNote: `Beta grátis. As ${BETA_SEATS} primeiras contas entram automaticamente. Código aberto (Apache-2.0).`,
    stepCreateTitle: 'Crie sua mídia',
    stepCreateBody: 'Na ferramenta que você já usa.',
    stepUploadTitle: 'Envie',
    stepUploadBody: 'Pelo site, ou pelo seu agente via MCP.',
    stepScheduleTitle: 'Agende e meça',
    stepScheduleBody: '{networks}.',
    agentHeading: 'Usa um agente de IA?',
    agentHint: 'Cole isto nele para ele usar os endereços certos.',
    agentPrompt: [
      'Um link do Post Engineer deu 404.',
      `Leia ${AGENT_PROMPT_URL} e use só os links de lá.`,
      'Para publicar, use o MCP:',
      AGENT_PROMPT_COMMAND,
    ].join('\n'),
    copyForAgent: 'Copiar para o agente',
    copied: 'Copiado',
    copyFailed: 'Não foi possível copiar. Selecione o texto e copie.',
  },
} as const;
