import { BETA_SEATS } from '@/lib/beta-limits';

const AGENT_PROMPT_URL = 'https://post-engineer.com/llms.txt';
const AGENT_PROMPT_COMMAND = 'npx -y post-engineer-mcp@latest';

export const notFoundStrings = {
  en: {
    notFound: {
      title: "This link doesn't exist. Post Engineer does.",
      description:
        'The page may have changed or the address is wrong. Here you schedule and publish the videos and images you made in another tool.',
      descriptionSignedIn:
        'The page may have changed or the address is wrong. Head back to your dashboard.',
      createAccount: 'Create a free account',
      howItWorks: 'See how it works',
      goToDashboard: 'Go to dashboard',
      viewDocs: 'View documentation',
      betaNote: `Free beta. The first ${BETA_SEATS} accounts are admitted automatically. Open source (Apache-2.0).`,
      stepCreateTitle: 'Create your media',
      stepCreateBody: 'In the tool you already use.',
      stepUploadTitle: 'Upload',
      stepUploadBody: 'On the site, or through your agent via MCP.',
      stepScheduleTitle: 'Schedule and measure',
      stepScheduleBody: 'YouTube, LinkedIn, Bluesky, Pinterest, Telegram and more.',
      agentHeading: 'Using an AI agent?',
      agentHint: 'Paste this into it so it uses the right addresses.',
      agentPrompt: [
        'A Post Engineer link returned 404.',
        `Read ${AGENT_PROMPT_URL} and use only the links from there.`,
        'To publish, use the MCP:',
        AGENT_PROMPT_COMMAND,
      ].join('\n'),
      copyForAgent: 'Copy for the agent',
      copied: 'Copied',
      copyFailed: "Couldn't copy. Select the text and copy it.",
    },
  },
  pt: {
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
      stepScheduleBody: 'YouTube, LinkedIn, Bluesky, Pinterest, Telegram e mais.',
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
  },
} as const;
