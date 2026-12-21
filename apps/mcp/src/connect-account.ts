import { z } from 'zod';

import type { PostEngineerClient } from './client.js';
import { ACCOUNT_PROVIDERS, isOAuthConnectProvider, isWebOnlyConnectProvider, type DirectConnectProvider, type WebOnlyConnectProvider } from './contracts/providers.js';
import { getErrorMessage } from './errors.js';

function connectGuidance(provider: string): string {
  if (provider === 'tumblr') {
    return `After you authorize, choose which Tumblr blog to connect on the blog-selection screen; each connected account is one blog. Verify with accounts (action: list).`;
  }
  if (provider === 'blogger') {
    return `After you authorize Google, pick the blog to connect in the popup that opens — Post Engineer never guesses a blog from your Google account. Once the blog is saved, verify with accounts (action: list).`;
  }
  return `Once you authorize, the account is connected automatically. Verify with accounts (action: list).`;
}

export const ConnectAccountShape = {
  provider: z.enum(ACCOUNT_PROVIDERS).describe('Platform.'),
};

export const ConnectAccountSchema = z.object(ConnectAccountShape);

type ConnectAccountArgs = z.infer<typeof ConnectAccountSchema>;

const ACCOUNTS_PAGE = 'https://post-engineer.com/accounts';

const DIRECT_CONNECT_INSTRUCTIONS: Record<DirectConnectProvider, string> = {
  bluesky: `Bluesky connects with an app password, which this tool never accepts. Open ${ACCOUNTS_PAGE}, choose Bluesky, and paste the handle and app password there — the credential is stored encrypted and never passes through this conversation.`,
  '3speak': `3Speak connects with a Hive posting key, which this tool never accepts. Open ${ACCOUNTS_PAGE}, choose 3Speak, and paste the Hive username and posting key there — the credential is stored encrypted and never passes through this conversation.`,
  rumble: `Rumble connects with a channel ID and an upload access token, which this tool never accepts. Open ${ACCOUNTS_PAGE}, choose Rumble, and paste both there — the credential is stored encrypted and never passes through this conversation.`,
  telegram: `Telegram connects with a @BotFather bot token and a chat ID, which this tool never accepts. Open ${ACCOUNTS_PAGE}, choose Telegram, and paste both there — the credential is stored encrypted and never passes through this conversation.`,
  ghost: `Ghost connects with a site Admin API URL and an Admin API key (id:secret from Settings → Integrations → Custom integration), which this tool never accepts. Open ${ACCOUNTS_PAGE}, choose Ghost, and paste both there — the credential is stored encrypted and never passes through this conversation.`,
  wordpress: `WordPress connects with a site URL, a username and an Application Password generated under Users → Profile → Application Passwords, which this tool never accepts. The site must use HTTPS and expose the REST API. Open ${ACCOUNTS_PAGE}, choose WordPress, and paste all three there — the credential is stored encrypted and never passes through this conversation.`,
  devto: `Dev.to connects with a personal API key, which this tool never accepts. Open ${ACCOUNTS_PAGE}, choose Dev.to, and paste the API key generated in Dev.to Settings → Extensions there — the credential is stored encrypted and never passes through this conversation.`,
  hashnode: `For Hashnode, a Personal Access Token and a publication choice are both required, and this tool never accepts the token. The publication needs an active Hashnode Pro plan. Open ${ACCOUNTS_PAGE}, choose Hashnode, and paste the token there, then pick a publication — without a publication the account is not connected and cannot publish. The credential is stored encrypted and never passes through this conversation.`,
};

const WEB_ONLY_CONNECT_INSTRUCTIONS: Record<WebOnlyConnectProvider, string> = {
  mastodon: `Mastodon connects per instance through a browser OAuth flow, and this tool never accepts an instance host or credentials. Open ${ACCOUNTS_PAGE}, choose Mastodon, enter your instance host (for example mastodon.social), and authorize Post Engineer there — the app is registered on that instance and the token is stored encrypted.`,
};

export async function handleConnectAccount(
  client: PostEngineerClient,
  args: ConnectAccountArgs
): Promise<{ content: { type: 'text'; text: string }[]; isError?: boolean }> {
  if (isWebOnlyConnectProvider(args.provider)) {
    return {
      content: [
        {
          type: 'text',
          text: `${WEB_ONLY_CONNECT_INSTRUCTIONS[args.provider]}\n\nOnce the account is connected, verify with accounts (action: list).`,
        },
      ],
    };
  }
  if (!isOAuthConnectProvider(args.provider)) {
    return {
      content: [
        {
          type: 'text',
          text: `${DIRECT_CONNECT_INSTRUCTIONS[args.provider]}\n\nOnce the account is saved, verify with accounts (action: list).`,
        },
      ],
    };
  }

  try {
    const parsed = z.object({ auth_url: z.string().url() }).safeParse(await client.getOAuthConnectUrl(args.provider));
    if (!parsed.success) {
      return {
        content: [
          {
            type: 'text',
            text: `Error in accounts_write · connect: the connect endpoint for ${args.provider} did not return an auth_url. Retry accounts (action: connect, provider: ${args.provider}), or connect at post-engineer.com/accounts.`,
          },
        ],
        isError: true,
      };
    }
    const result = parsed.data;
    if (new URL(result.auth_url).protocol !== 'https:') {
      return {
        content: [
          {
            type: 'text',
            text: `Error in accounts_write · connect: the connect endpoint for ${args.provider} returned a non-https auth_url. Retry accounts (action: connect, provider: ${args.provider}), or connect at post-engineer.com/accounts.`,
          },
        ],
        isError: true,
      };
    }
    return {
      content: [
        {
          type: 'text',
          text:
            `To connect your ${args.provider} account, open this URL in a browser where you are signed in to Post Engineer with the same account as this API key, and authorize Post Engineer:\n\n` +
            `${result.auth_url}\n\n` +
connectGuidance(args.provider),
        },
      ],
    };
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `Error in accounts_write · connect: ${getErrorMessage(error)}. Retry accounts (action: connect, provider: ${args.provider}), or connect at post-engineer.com/accounts.`,
        },
      ],
      isError: true,
    };
  }
}
