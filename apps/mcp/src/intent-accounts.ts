import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, actionShape, byAction } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { ConnectAccountShape, handleConnectAccount } from './connect-account.js';
import { personaRefShape, resolveAccountRef, withPersona } from './refs.js';
import { withRecipeNudge, type RecipeSession } from './recipe-session.js';
import { DESTRUCTIVE, titled } from './tool-annotations.js';
import { DisconnectAccountShape, handleDisconnectAccount, handleListSocialAccounts } from './tools.js';
import { GetPersonaPublishingAccountsShape, SetPersonaPublishingAccountsShape, handleGetPersonaPublishingAccounts, handleSetPersonaPublishingAccounts } from './tools-publishing-accounts.js';
import { handleListPinterestBoards } from './tools-pinterest.js';

const PROVIDERS = DisconnectAccountShape.provider;

const ACCOUNTS_SPECS = {
  list: { provider: PROVIDERS.optional().describe('Only the accounts of this network.') },
  connect: ConnectAccountShape,
  disconnect: {
    account: z.string().min(1, 'account is required').describe('The account to disconnect, by name or id (accounts list shows both).'),
    provider: PROVIDERS.optional().describe('Narrow a name that exists on several networks.'),
  },
  get_persona_publishing: personaRefShape(GetPersonaPublishingAccountsShape),
  set_persona_publishing: personaRefShape(SetPersonaPublishingAccountsShape),
  list_boards: { account: z.string().min(1, 'account is required').describe('The Pinterest account, by name or id.') },
};

const AccountsDescription = actionDescription(
  'Connected social accounts. list: every account with the ids and names to publish with, plus each channel avatar as an image. connect: returns the link that connects the account, an OAuth authorization for the networks that support it, or the Post Engineer accounts page for the networks that take a credential, which this tool never accepts. disconnect: removes an account. get_persona_publishing / set_persona_publishing: the accounts a persona publishes to by default (set replaces them all). list_boards: the boards of a Pinterest account.',
  ACCOUNTS_SPECS,
);

export function registerAccountTools(server: McpServer, client: PostEngineerClient, session: RecipeSession): void {
  server.tool(
    'accounts',
    AccountsDescription,
    actionShape(ACCOUNTS_SPECS),
    titled(DESTRUCTIVE, 'List and manage social accounts'),
    byAction(
      {
        list: withRecipeNudge(session, 'accounts_list', async (args) => handleListSocialAccounts(client, { provider: args.provider })),
        connect: async (args) => handleConnectAccount(client, args),
        disconnect: async (args) => {
          const outcome = await resolveAccountRef(client, args.account, args.provider);
          if (outcome.kind === 'response') return outcome.response;
          return handleDisconnectAccount(client, { provider: outcome.value.provider as typeof args.provider & string, providerAccountId: outcome.value.id });
        },
        get_persona_publishing: (args) => withPersona(client, args, (resolved) => handleGetPersonaPublishingAccounts(client, resolved)),
        set_persona_publishing: (args) => withPersona(client, args, (resolved) => handleSetPersonaPublishingAccounts(client, resolved)),
        list_boards: async (args) => {
          const outcome = await resolveAccountRef(client, args.account, 'pinterest');
          if (outcome.kind === 'response') return outcome.response;
          return handleListPinterestBoards(client, { accountId: outcome.value.id });
        },
      },
      ACCOUNTS_SPECS,
      'accounts',
    ),
  );
}
