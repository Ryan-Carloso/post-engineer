import { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import {
  createUserPrompt,
  deleteUserPrompt,
  getPromptPersonas,
  listPromptVersions,
  restorePromptVersion,
  setPromptPersonas,
  updateUserPrompt,
} from './client-prompt-library.js';
import {
  PROMPT_KINDS,
  PROMPT_PERSONA_LINK_LIMIT,
  PROMPT_VERSION_LIST_LIMITS,
  PROMPT_VERSION_MAX,
  PROMPT_VISIBILITIES,
  USER_PROMPT_LIMITS,
  USER_PROMPT_SLUG_PATTERN,
} from './contracts/prompts.js';
import { createRefResolvers } from './refs.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

export const SlugField = z
  .string()
  .max(USER_PROMPT_LIMITS.slug)
  .regex(USER_PROMPT_SLUG_PATTERN, 'A prompt slug is lowercase letters, digits and hyphens, up to 64 characters. prompts (action: list) shows the valid ones.')
  .describe('Prompt slug: lowercase letters, digits, hyphens.');

const TitleField = z.string().min(1).max(USER_PROMPT_LIMITS.title).describe('A short title. The prompt slug is derived from it.');

const PromptField = z.string().min(1).max(USER_PROMPT_LIMITS.prompt).describe('The prompt text.');

const VisibilityField = z
  .enum(PROMPT_VISIBILITIES)
  .describe('"private" (default): only this account. "public": anyone can read it.');

const KindField = z.enum(PROMPT_KINDS).describe('Prompt kind: script, video, image or general.');

export const CreatePromptShape = {
  title: TitleField,
  prompt: PromptField,
  kind: KindField,
  visibility: VisibilityField.optional(),
};

export const UpdatePromptShape = {
  slug: SlugField,
  title: TitleField.optional(),
  prompt: PromptField.optional(),
  kind: KindField.optional(),
  visibility: VisibilityField.optional(),
};

export const DeletePromptShape = { slug: SlugField };

const VersionField = z.number().int().min(1).max(PROMPT_VERSION_MAX);

export const VersionsPromptShape = {
  slug: SlugField,
  version: VersionField.optional().describe(
    'Version number: versions reads this version in full. Leave it out to list the versions, newest first, with a short preview each.',
  ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(PROMPT_VERSION_LIST_LIMITS.max)
    .optional()
    .describe(`How many versions to list (default ${PROMPT_VERSION_LIST_LIMITS.default}, max ${PROMPT_VERSION_LIST_LIMITS.max}).`),
  before: z
    .number()
    .int()
    .min(2)
    .max(PROMPT_VERSION_MAX)
    .optional()
    .describe('List versions older than this one. Pass the nextCursor of the previous page.'),
};

export const RestorePromptShape = {
  slug: SlugField,
  version: VersionField.describe('The version whose text becomes the current text.'),
  expectedCurrentVersion: VersionField.describe(
    'The currentVersion you saw in versions. The restore is refused when the prompt changed since.',
  ),
};

export const PromptPersonasShape = { slug: SlugField };

export const LinkPromptPersonasShape = {
  slug: SlugField,
  personas: z
    .array(z.string().min(1))
    .max(PROMPT_PERSONA_LINK_LIMIT)
    .describe(
      `Persona names or ids that use this prompt (at most ${PROMPT_PERSONA_LINK_LIMIT}). Replaces the current set; send an empty list to unlink every persona.`,
    ),
};

function invalid(tool: string, action: string, message: string): McpToolResponse {
  return { content: [{ type: 'text', text: `Error in ${tool} · ${action}: ${message}` }], isError: true };
}

export async function handleCreatePrompt(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof CreatePromptShape>>,
): Promise<McpToolResponse> {
  return handleLibraryCall('prompts_write', 'create', () => createUserPrompt(client, args), 'Prompt created');
}

export async function handleUpdatePrompt(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof UpdatePromptShape>>,
): Promise<McpToolResponse> {
  const { slug, ...changes } = args;
  if (Object.keys(changes).length === 0) {
    return invalid('prompts_write', 'update', 'send at least one of title, prompt, kind or visibility.');
  }
  return handleLibraryCall('prompts_write', 'update', () => updateUserPrompt(client, slug, changes), 'Prompt updated');
}

export async function handleDeletePrompt(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof DeletePromptShape>>,
): Promise<McpToolResponse> {
  return handleLibraryCall('prompts_write', 'delete', () => deleteUserPrompt(client, args.slug), 'Prompt deleted');
}

export async function handleListPromptVersions(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof VersionsPromptShape>>,
): Promise<McpToolResponse> {
  const { slug, ...options } = args;
  if (options.version !== undefined && (options.limit !== undefined || options.before !== undefined)) {
    return invalid('prompts', 'versions', 'version reads one version; limit and before page the list. Send one or the other.');
  }
  return handleLibraryCall('prompts', 'versions', () => listPromptVersions(client, slug, options));
}

export async function handleRestorePrompt(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof RestorePromptShape>>,
): Promise<McpToolResponse> {
  return handleLibraryCall(
    'prompts_write',
    'restore',
    () => restorePromptVersion(client, args.slug, args.version, args.expectedCurrentVersion),
    (result) => (result.restored ? `Prompt restored as version ${result.prompt.version}` : 'Already the current text; nothing changed'),
  );
}

export async function handlePromptPersonas(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof PromptPersonasShape>>,
): Promise<McpToolResponse> {
  return handleLibraryCall('prompts', 'personas', () => getPromptPersonas(client, args.slug));
}

export async function handleLinkPromptPersonas(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof LinkPromptPersonasShape>>,
): Promise<McpToolResponse> {
  const resolvers = createRefResolvers(client);
  const personaIds: string[] = [];
  for (const ref of args.personas) {
    const outcome = await resolvers.persona(ref);
    if (outcome.kind === 'response') return outcome.response;
    if (!personaIds.includes(outcome.value.id)) personaIds.push(outcome.value.id);
  }
  return handleLibraryCall(
    'prompts_write',
    'link_personas',
    () => setPromptPersonas(client, args.slug, personaIds),
    'Prompt personas updated',
  );
}
