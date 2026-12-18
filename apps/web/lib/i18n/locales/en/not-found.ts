import { BETA_SEATS } from '@/lib/beta-limits';
const AGENT_PROMPT_URL = 'https://post-engineer.com/llms.txt';
const AGENT_PROMPT_COMMAND = 'npx -y post-engineer-mcp@latest';

export const notFoundStrings = {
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
    stepScheduleBody: '{networks}.',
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
} as const;
