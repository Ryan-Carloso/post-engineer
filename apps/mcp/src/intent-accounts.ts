import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, movedTo, registerActionTool } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { ConnectAccountShape, handleConnectAccount } from './connect-account.js';
import { personaRefShape, resolveAccountRef, withPersona } from './refs.js';
import { withRecipeNudge, type RecipeSession } from './recipe-session.js';
import { DESTRUCTIVE, READ_ONLY, titled } from './tool-annotations.js';
import { DisconnectAccountShape, handleDisconnectAccount, handleListSocialAccounts } from './tools.js';
import { jsonText, type McpToolResponse } from './tools-call.js';
import { GetPersonaPublishingAccountsShape, SetPersonaPublishingAccountsShape, handleGetPersonaPublishingAccounts, handleSetPersonaPublishingAccounts } from './tools-publishing-accounts.js';
import { handleListPinterestBoards } from './tools-pinterest.js';

const PROVIDERS = DisconnectAccountShape.provider;

const ACCOUNTS_READ_SPECS = {
  list: { provider: PROVIDERS.optional().describe('Only the accounts of this network.') },
  get_persona_publishing: personaRefShape(GetPersonaPublishingAccountsShape),
  list_boards: { account: z.string().min(1, 'account is required').describe('The Pinterest account, by name or id.') },
};

const ACCOUNTS_WRITE_SPECS = {
  connect: ConnectAccountShape,
  disconnect: {
    account: z.string().min(1, 'account is required').describe('The account to disconnect, by name or id.'),
    provider: PROVIDERS.optional().describe('Narrow a name that exists on several networks.'),
  },
  set_persona_publishing: personaRefShape(SetPersonaPublishingAccountsShape),
};

const AccountsReadDescription = actionDescription(
  'Your connected social accounts, read-only. list: every account with the ids and names to publish with. get_persona_publishing: the accounts a persona publishes to by default. list_boards: the boards of a Pinterest account. To connect (which never takes a credential here), disconnect or rebind the accounts a persona publishes to, use accounts_write.',
  ACCOUNTS_READ_SPECS,
);

function filterByProvider(response: McpToolResponse, provider: string | undefined): McpToolResponse {
  if (provider === undefined || response.isError === true) return response;
  const [first] = response.content;
  if (first?.type !== 'text') return response;
  let parsed: unknown;
  try {
    parsed = JSON.parse(first.text);
  } catch {
    return response;
  }
  const accounts = typeof parsed === 'object' && parsed !== null ? (parsed as { accounts?: unknown }).accounts : undefined;
  if (!Array.isArray(accounts)) return response;
  const kept = accounts.filter((entry) => typeof entry === 'object' && entry !== null && (entry as { provider?: unknown }).provider === provider);
  return { ...response, content: [{ type: 'text', text: jsonText({ ...(parsed as object), accounts: kept }) }] };
}

export function registerAccountTools(server: McpServer, client: PostEngineerClient, session: RecipeSession): void {
  registerActionTool(server, 'accounts', AccountsReadDescription, ACCOUNTS_READ_SPECS, titled(READ_ONLY, 'Read social accounts'), {
    list: withRecipeNudge(session, 'accounts_list', async (args) => filterByProvider(await handleListSocialAccounts(client), args.provider)),
    get_persona_publishing: (args) => withPersona(client, args, (resolved) => handleGetPersonaPublishingAccounts(client, resolved)),
    list_boards: async (args) => {
      const outcome = await resolveAccountRef(client, args.account, 'pinterest');
      if (outcome.kind === 'response') return outcome.response;
      return handleListPinterestBoards(client, { accountId: outcome.value.id });
    },
  }, { movedActions: movedTo('accounts_write', ACCOUNTS_WRITE_SPECS) });

  registerActionTool(
    server,
    'accounts_write',
    actionDescription(
      'Connect and manage your social accounts. connect: returns the link that connects the account, an OAuth authorization for the networks that support it, or the Post Engineer accounts page for the networks that take a credential, which this tool never accepts. disconnect: removes an account. set_persona_publishing: the accounts a persona publishes to by default (it replaces them all). To list accounts, use accounts (action: list).',
      ACCOUNTS_WRITE_SPECS,
    ),
    ACCOUNTS_WRITE_SPECS,
    titled(DESTRUCTIVE, 'Connect and manage social accounts'),
    {
      connect: async (args) => handleConnectAccount(client, args),
      disconnect: async (args) => {
        const outcome = await resolveAccountRef(client, args.account, args.provider);
        if (outcome.kind === 'response') return outcome.response;
        return handleDisconnectAccount(client, { provider: outcome.value.provider as typeof args.provider & string, providerAccountId: outcome.value.id });
      },
      set_persona_publishing: (args) => withPersona(client, args, (resolved) => handleSetPersonaPublishingAccounts(client, resolved)),
    },
    { movedActions: movedTo('accounts', ACCOUNTS_READ_SPECS) },
  );
}
