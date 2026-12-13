import { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import { UnknownPromptSlugError, getPrompt, listPrompts } from './client-prompts.js';
import { getErrorMessage } from './errors.js';
import { PROMPT_RUN_TOPIC_MAX_LENGTH, PROMPT_SEARCH_MAX_LENGTH, PROMPT_SOURCES } from './contracts/prompts.js';
import { movedTo, registerActionTool, actionDescription } from './action-tool.js';
import { createRefResolvers } from './refs.js';
import { jsonText, type McpToolResponse } from './tools-call.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { DESTRUCTIVE, READ_ONLY, titled } from './tool-annotations.js';
import {
  CreatePromptShape,
  DeletePromptShape,
  LinkPromptPersonasShape,
  PromptPersonasShape,
  RestorePromptShape,
  UpdatePromptShape,
  VersionsPromptShape,
  handleCreatePrompt,
  handleDeletePrompt,
  handleLinkPromptPersonas,
  handleListPromptVersions,
  handlePromptPersonas,
  handleRestorePrompt,
  handleUpdatePrompt,
} from './tools-prompt-library.js';
import { RecipeSession, isRecipeSlug, recipeRunText, type McpTransportKind } from './recipe-session.js';

export { type McpTransportKind } from './recipe-session.js';

export { SERVER_INSTRUCTIONS } from './server-instructions.js';

const ListPromptsDescription =
  'List the available prompts (slug, title, source): your own and other users\' public ones. Call this BEFORE writing copy when the user\'s request describes a topic rather than ready text. Then call prompts (action: get) with the matching slug to load the full workflow for that prompt.';

export const ListPromptsShape = {
  query: z.string().max(PROMPT_SEARCH_MAX_LENGTH).optional().describe('Words to find in slug or title.'),
  source: z.enum(PROMPT_SOURCES).optional().describe('Only own or community prompts.'),
};

const ListPromptsSchema = z.object(ListPromptsShape);

interface ListedPrompts {
  response: McpToolResponse;
  listedAny: boolean;
}

async function fetchPromptList(client: PostEngineerClient, args: unknown): Promise<ListedPrompts> {
  const parsed = ListPromptsSchema.safeParse(args);
  if (!parsed.success) {
    return {
      response: errorResponse('listing prompts', 'query must be at most 100 characters and source one of own, community.'),
      listedAny: false,
    };
  }
  try {
    const prompts = await listPrompts(client, parsed.data);
    return {
      response: { content: [{ type: 'text', text: jsonText(prompts) }] },
      listedAny: prompts.length > 0,
    };
  } catch (error) {
    return { response: errorResponse('listing prompts', getErrorMessage(error)), listedAny: false };
  }
}

export async function handleListPrompts(client: PostEngineerClient, args: unknown = {}): Promise<McpToolResponse> {
  return (await fetchPromptList(client, args)).response;
}

const GetPromptDescription =
  'Return the full prompt for one slug from prompts (action: list): one of yours or a public community prompt. Load only the prompt the agent will follow, and pass its versionId as promptVersionId on scripts_write (action: create) or publish_video (action: publish_existing, mode scheduled). Optional persona, account and topic add a Context for this run block. Unknown slugs fail with the list of valid slugs — call prompts (action: list) first when unsure.';

export const GetPromptShape = {
  slug: z.string().min(1, 'slug is required').describe('Prompt slug: lowercase letters, digits, hyphens.'),
  persona: z.string().min(1).optional().describe('Optional persona for this run, by name or id (personas (action: list) shows both).'),
  account: z.string().min(1).optional().describe('Optional account for this run, by name or id (accounts (action: list) shows both).'),
  topic: z
    .string()
    .min(1)
    .max(PROMPT_RUN_TOPIC_MAX_LENGTH)
    .optional()
    .describe(`Optional topic for this run, at most ${PROMPT_RUN_TOPIC_MAX_LENGTH} characters.`),
};

const GetPromptSchema = z.object(GetPromptShape);

interface FetchedPrompt {
  response: McpToolResponse;
  publicPrompt: boolean;
}

async function fetchPromptResponse(client: PostEngineerClient, args: unknown): Promise<FetchedPrompt> {
  const parsed = GetPromptSchema.safeParse(args);
  if (!parsed.success) {
    const topicIssue = parsed.error.issues.find((issue) => issue.path.join('.') === 'topic');
    const message =
      topicIssue !== undefined
        ? `topic must be at most ${PROMPT_RUN_TOPIC_MAX_LENGTH} characters.`
        : 'slug is required. Call prompts (action: list) for the valid slugs.';
    return { response: errorResponse('getting prompt', message), publicPrompt: false };
  }
  const contextLines: string[] = [];
  if (parsed.data.persona !== undefined || parsed.data.account !== undefined) {
    const resolvers = createRefResolvers(client);
    if (parsed.data.persona !== undefined) {
      const outcome = await resolvers.persona(parsed.data.persona);
      if (outcome.kind === 'response') return { response: outcome.response, publicPrompt: false };
      const name = outcome.value.name === null ? outcome.value.id : outcome.value.name;
      contextLines.push(`- Persona: ${name} (${outcome.value.id})${outcome.value.niche === null ? '' : ` — niche: ${outcome.value.niche}`}`);
    }
    if (parsed.data.account !== undefined) {
      const outcome = await resolvers.account(parsed.data.account);
      if (outcome.kind === 'response') return { response: outcome.response, publicPrompt: false };
      contextLines.push(`- Account: ${outcome.value.label} (${outcome.value.provider}, ${outcome.value.id})`);
    }
  }
  if (parsed.data.topic !== undefined) contextLines.push(`- Topic: ${parsed.data.topic}`);
  try {
    const prompt = await getPrompt(client, parsed.data.slug);
    const context = contextLines.length === 0 ? '' : `\n\nContext for this run:\n${contextLines.join('\n')}`;
    return {
      response: { content: [{ type: 'text', text: `${recipeRunText(prompt)}${context}` }] },
      publicPrompt: prompt.visibility === 'public',
    };
  } catch (error) {
    const message = error instanceof UnknownPromptSlugError ? error.message : getErrorMessage(error);
    return { response: errorResponse('getting prompt', message), publicPrompt: false };
  }
}

export async function handleGetPrompt(client: PostEngineerClient, args: unknown): Promise<McpToolResponse> {
  return (await fetchPromptResponse(client, args)).response;
}

function errorResponse(action: string, message: string): McpToolResponse {
  return { content: [{ type: 'text', text: `Error ${action}: ${message}` }], isError: true };
}

const PROMPTS_READ_SPECS = {
  list: ListPromptsShape,
  get: GetPromptShape,
  versions: VersionsPromptShape,
  personas: PromptPersonasShape,
};

const PROMPTS_WRITE_SPECS = {
  create: CreatePromptShape,
  update: UpdatePromptShape,
  delete: DeletePromptShape,
  restore: RestorePromptShape,
  link_personas: LinkPromptPersonasShape,
};

const PROMPTS_READ_DESCRIPTION =
  `${ListPromptsDescription}\n${GetPromptDescription}\n` +
  'versions: the saved texts of your own prompt, newest first, with a short preview and the currentVersion (pass version to read one in full). ' +
  'personas: which of your personas use a prompt and which do not; only the prompt owner can read it, and a public prompt never shows who uses it. ' +
  'Unverified community prompts carry a notice, verified ones do not. To create, change, delete or restore your own prompts, or to link personas to a prompt, use prompts_write.';

const PROMPTS_WRITE_DESCRIPTION =
  'Create and change your own prompts. A prompt slug cannot change after creation. Prompts are private by default and only the owner can change one. ' +
  'Set visibility public so anyone can read a prompt, private to keep it to this account. ' +
  'create, update and delete: your own prompts. ' +
  'restore: makes an old version the current text by writing it as a new version; pass the currentVersion from prompts (action: versions) as expectedCurrentVersion, and the restore is refused if the prompt changed since. Experiment results count the new version separately from the old one, even with the same text. ' +
  'link_personas: replaces the set of personas that use a prompt with persona names or ids; an empty list unlinks every persona. Only the prompt owner can change the list. ' +
  'To read prompts, use prompts (action: list, get, versions or personas).';

export function registerPromptTools(server: McpServer, client: PostEngineerClient, transport: McpTransportKind): RecipeSession {
  const session = new RecipeSession(transport);
  registerActionTool(
    server,
    'prompts',
    actionDescription(PROMPTS_READ_DESCRIPTION, PROMPTS_READ_SPECS),
    PROMPTS_READ_SPECS,
    titled(READ_ONLY, 'Read prompts'),
    {
      list: async (args) => {
        const listed = await session.run(undefined, () => fetchPromptList(client, args));
        if (listed.response.isError !== true && listed.listedAny) session.recordRecipesListed();
        return listed.response;
      },
      get: async (args) => {
        const fetched = await session.run(args.slug, () => fetchPromptResponse(client, args));
        if (fetched.publicPrompt && isRecipeSlug(args.slug)) {
          session.recordRecipeFetched(args.slug);
        }
        return fetched.response;
      },
      versions: async (args) => handleListPromptVersions(client, args),
      personas: async (args) => handlePromptPersonas(client, args),
    },
    { movedActions: movedTo('prompts_write', PROMPTS_WRITE_SPECS) },
  );
  registerActionTool(
    server,
    'prompts_write',
    actionDescription(PROMPTS_WRITE_DESCRIPTION, PROMPTS_WRITE_SPECS),
    PROMPTS_WRITE_SPECS,
    titled(DESTRUCTIVE, 'Write prompts'),
    {
      create: async (args) => handleCreatePrompt(client, args),
      update: async (args) => handleUpdatePrompt(client, args),
      delete: async (args) => handleDeletePrompt(client, args),
      restore: async (args) => handleRestorePrompt(client, args),
      link_personas: async (args) => handleLinkPromptPersonas(client, args),
    },
    { movedActions: movedTo('prompts', PROMPTS_READ_SPECS) },
  );
  return session;
}
