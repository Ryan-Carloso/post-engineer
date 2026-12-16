import { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import { UnknownPromptSlugError, getPrompt, listPrompts } from './client-prompts.js';
import { SlugField } from './tools-prompt-library.js';
import { getErrorMessage } from './errors.js';
import { PROMPT_KINDS, PROMPT_RUN_TOPIC_MAX_LENGTH, PROMPT_SEARCH_MAX_LENGTH, PROMPT_SOURCES } from './contracts/prompts.js';
import { movedTo, registerActionTool, actionDescription } from './action-tool.js';
import { createRefResolvers } from './refs.js';
import { jsonText, type McpToolResponse } from './tools-call.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { DESTRUCTIVE_LOCAL, READ_ONLY_LOCAL, titled } from './tool-annotations.js';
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
  'List the available prompts (slug, title, source, kind): your own and other users\' public ones. Filter with kind (script, video, image or general); for a step, list the requested kind and also kind general plus community prompts. Call this BEFORE writing copy when the user\'s request describes a topic rather than ready text. Then call prompts (action: get) with the matching slug to load the full workflow for that prompt.';

export const ListPromptsShape = {
  query: z.string().max(PROMPT_SEARCH_MAX_LENGTH).optional().describe('Words to find in slug or title.'),
  source: z.enum(PROMPT_SOURCES).optional().describe('Only own or community prompts.'),
  kind: z
    .enum(PROMPT_KINDS)
    .optional()
    .describe('Only prompts of this kind: script, video, image or general.'),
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
      response: errorResponse(
        'listing prompts',
        'query must be at most 100 characters, source one of own, community, and kind one of script, video, image, general.',
      ),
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
  'Return the full prompt for one slug from prompts (action: list): one of yours or a verified public prompt; unverified community prompts are refused. Load only the prompt the agent will follow, and pass its versionId as promptVersionId on scripts_write (action: create) or publish_video (action: publish_existing, mode scheduled). Optional persona, account and topic add a Context for this run block. Unknown slugs fail with the list of valid slugs — call prompts (action: list) first when unsure.';

export const GetPromptShape = {
  slug: SlugField,
  persona: z.string().min(1).optional().describe('Optional persona for this run, by name or id.'),
  account: z.string().min(1).optional().describe('Optional account for this run, by name or id.'),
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

interface RunContext {
  kind: 'ok';
  lines: string[];
}

type RunContextOutcome = RunContext | { kind: 'response'; response: McpToolResponse };

async function personaLine(client: PostEngineerClient, ref: string): Promise<RunContextOutcome> {
  const outcome = await createRefResolvers(client).persona(ref);
  if (outcome.kind === 'response') return { kind: 'response', response: outcome.response };
  const name = outcome.value.name === null ? outcome.value.id : outcome.value.name;
  const niche = outcome.value.niche === null ? '' : ` — niche: ${outcome.value.niche}`;
  return { kind: 'ok', lines: [`- Persona: ${name} (${outcome.value.id})${niche}`] };
}

async function accountLine(client: PostEngineerClient, ref: string): Promise<RunContextOutcome> {
  const outcome = await createRefResolvers(client).account(ref);
  if (outcome.kind === 'response') return { kind: 'response', response: outcome.response };
  return { kind: 'ok', lines: [`- Account: ${outcome.value.label} (${outcome.value.provider}, ${outcome.value.id})`] };
}

async function runContext(
  client: PostEngineerClient,
  args: { persona?: string; account?: string },
): Promise<RunContextOutcome> {
  const lines: string[] = [];
  for (const resolve of [
    args.persona === undefined ? null : () => personaLine(client, args.persona as string),
    args.account === undefined ? null : () => accountLine(client, args.account as string),
  ]) {
    if (resolve === null) continue;
    const outcome = await resolve();
    if (outcome.kind === 'response') return outcome;
    lines.push(...outcome.lines);
  }
  return { kind: 'ok', lines };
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
  const context = await runContext(client, parsed.data);
  if (context.kind === 'response') return { response: context.response, publicPrompt: false };
  const contextLines = context.lines;
  if (parsed.data.topic !== undefined) contextLines.push(`- Topic: ${parsed.data.topic}`);
  try {
    const prompt = await getPrompt(client, parsed.data.slug);
    if (prompt.source === 'community' && !prompt.verified) {
      return {
        response: errorResponse(
          'getting prompt',
          `prompt ${JSON.stringify(parsed.data.slug)} is a public community prompt that post-engineer has not verified, so its body is not delivered to the agent. Call prompts (action: list) for your own or verified prompts, or open this prompt in Post Engineer to review it yourself.`,
        ),
        publicPrompt: false,
      };
    }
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

export const PROMPT_CATALOG_MAX_ENTRIES = 20;
const PROMPT_CATALOG_MAX_CHARS = 2000;

export function formatPromptCatalog(
  prompts: Array<{ slug: string; title: string; source: string; verified: boolean }>,
): string {
  const trusted = prompts.filter((prompt) => prompt.source === 'own' || prompt.verified === true);
  const entries = trusted.slice(0, PROMPT_CATALOG_MAX_ENTRIES);
  const truncationNotice = 'Catalog truncated: call prompts (action: list) for the full catalog.';
  let text = '';
  let truncated = trusted.length > entries.length;
  for (const [index, prompt] of entries.entries()) {
    const line = `${prompt.slug}: ${prompt.title}`;
    const nextText = text.length === 0 ? line : `${text}\n${line}`;
    const moreEntries = index < entries.length - 1 || truncated;
    const noticeLength = moreEntries ? truncationNotice.length + 1 : 0;
    if (nextText.length + noticeLength > PROMPT_CATALOG_MAX_CHARS) {
      truncated = true;
      break;
    }
    text = nextText;
  }
  if (!truncated) return text;
  if (text.length === 0) return truncationNotice;
  return `${text}\n${truncationNotice}`;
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
  'Unverified community prompts are refused on get. To create, change, delete or restore your own prompts, or to link personas to a prompt, use prompts_write.';

const PROMPTS_WRITE_DESCRIPTION =
  'Create and change your own prompts. A prompt slug cannot change after creation. Prompts are private by default and only the owner can change one. kind is required on create (script, video, image or general) and optional on update. ' +
  'Set visibility public so anyone can read a prompt, private to keep it to this account. ' +
  'create, update and delete: your own prompts. ' +
  'restore: makes an old version the current text by writing it as a new version; pass the currentVersion from prompts (action: versions) as expectedCurrentVersion, and the restore is refused if the prompt changed since. Experiment results count the new version separately from the old one, even with the same text. ' +
  'link_personas: replaces the set of personas that use a prompt with persona names or ids; an empty list unlinks every persona. Only the prompt owner can change the list. ' +
  'To read prompts, use prompts (action: list, get, versions or personas).';

export function registerPromptTools(
  server: McpServer,
  client: PostEngineerClient,
  transport: McpTransportKind,
  catalogText?: string,
): RecipeSession {
  const session = new RecipeSession(transport);
  const catalog = catalogText === undefined || catalogText === '' ? '' : `\nAvailable prompts:\n${catalogText}`;
  registerActionTool(
    server,
    'prompts',
    actionDescription(`${PROMPTS_READ_DESCRIPTION}${catalog}`, PROMPTS_READ_SPECS),
    PROMPTS_READ_SPECS,
    titled(READ_ONLY_LOCAL, 'Read prompts'),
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
    titled(DESTRUCTIVE_LOCAL, 'Write prompts'),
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
