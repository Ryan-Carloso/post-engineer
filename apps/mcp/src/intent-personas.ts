import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, movedTo, offeredSpecs, registerActionTool, type ActionOptions } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { getPersonaPublishingAccounts } from './client-publishing-accounts.js';
import { MalformedContractResponseError } from './contract-response.js';
import { handlePersonaDelete } from './persona-delete.js';
import { GetCardShape, RenderPromptShape, handleGetPersonaCard, handleRenderPersonaPrompt } from './persona-card-actions.js';
import { UpdatePersonaShape, handleUpdatePersona } from './persona-update.js';
import { PERSONA_REF, personaRefShape, withPersona } from './refs.js';
import { withRecipeNudge, type RecipeSession } from './recipe-session.js';
import { CreatePersonaRemoteSchema, CreatePersonaRemoteShape, UpdatePersonaRemoteSchema, UpdatePersonaRemoteShape } from './remote-shapes.js';
import { DESTRUCTIVE, READ_ONLY_LOCAL, titled } from './tool-annotations.js';
import { POINTER_IMAGES, POINTER_PERSONA_ACCOUNTS } from './server-instructions.js';
import { PipelineEdgeSchema, PipelineNameSchema, PipelineNodeSchema, PipelineSlugSchema } from './contracts/persona-pipeline.js';
import { readPersonaPipeline, writePersonaPipeline } from './client-persona-pipeline.js';
import { CreatePersonaSchema, CreatePersonaShape, handleCreatePersona, handleLibraryCall, handleListPersonas } from './tools.js';
import type { McpToolResponse } from './tools-call.js';

const DeleteFields = {
  persona: PERSONA_REF.describe('The persona to delete, by name or id. DESTRUCTIVE and irreversible.'),
  confirmToken: z.string().min(1).optional().describe('Omit it first: the call only previews what would be removed and returns a token. Send that token to delete.'),
};

const PIPELINE_FIELD = PipelineSlugSchema.optional().describe(
  'Slug of the persona pipeline. Omit for the persona\'s default pipeline.',
);

const PERSONAS_READ_SPECS = {
  list: {},
  get: { persona: PERSONA_REF },
  get_pipeline: {
    persona: PERSONA_REF,
    pipeline: PIPELINE_FIELD,
  },
};

const PERSONAS_WRITE_SPECS = {
  create: CreatePersonaShape,
  update: personaRefShape(UpdatePersonaShape),
  delete: DeleteFields,
  set_pipeline: {
    persona: PERSONA_REF,
    pipeline: PIPELINE_FIELD,
    name: PipelineNameSchema.optional().describe('Name shown for this pipeline.'),
    isDefault: z.boolean().optional().describe('Make this the pipeline used when no slug is given.'),
    nodes: z
      .array(PipelineNodeSchema)
      .min(1)
      .describe('Graph nodes. A custom node needs config.label; every config also takes instructions and routine.'),
    edges: z.array(PipelineEdgeSchema).describe('Graph edges between node ids.'),
  },
};

function personasOptions(remote: boolean): ActionOptions<typeof PERSONAS_WRITE_SPECS> {
  return remote ? { variants: { create: CreatePersonaRemoteShape, update: personaRefShape(UpdatePersonaRemoteShape) } } : {};
}

async function getPersona(client: PostEngineerClient, args: { personaId: string }): Promise<McpToolResponse> {
  return handleLibraryCall(async () => {
    const [listing, publishing] = await Promise.all([
      client.listPersonas(),
      getPersonaPublishingAccounts(client, args.personaId).catch((error) => {
        if (error instanceof MalformedContractResponseError) return undefined;
        throw error;
      }),
    ]);
    const persona = listing.personas.find((entry) => entry.id === args.personaId);
    if (persona === undefined) throw new Error(`No persona with id ${args.personaId}. Call personas with action "list" to see them.`);
    return { persona, boundAccounts: publishing?.defaults ?? null };
  }, 'getting persona');
}

export function registerPersonaTools(server: McpServer, client: PostEngineerClient, session: RecipeSession, remote: boolean): void {
  const options = personasOptions(remote);
  registerActionTool(
    server,
    'personas',
    actionDescription(
      `Your personas (a named group of publishing accounts with an optional photo and identity card), read-only. list: names and ids. get: one persona with its bound publishing accounts. get_pipeline: one pipeline of the persona (pipeline picks it by slug, omitted means the default) plus how many items are ready or claimed at each node, and a queue summary (total ready, total claimed, oldest ready timestamp). To create, change or delete a persona, or to replace its pipeline graph, use personas_write. ${POINTER_PERSONA_ACCOUNTS} ${POINTER_IMAGES}`,
      PERSONAS_READ_SPECS,
    ),
    PERSONAS_READ_SPECS,
    titled(READ_ONLY_LOCAL, 'Read personas'),
    {
      list: withRecipeNudge(session, 'personas_list', async () => handleListPersonas(client)),
      get: (args) => withPersona(client, args, (resolved) => getPersona(client, resolved)),
      get_pipeline: (args) => withPersona(client, args, (resolved) => handleLibraryCall(
        () => readPersonaPipeline(client, resolved.personaId, { pipeline: resolved.pipeline }),
        'reading persona pipeline',
      )),
    },
    { movedActions: movedTo('personas_write', PERSONAS_WRITE_SPECS) },
  );

  registerActionTool(
    server,
    'personas_write',
    actionDescription(
      `Create and change your personas. create: at least one publishing account is REQUIRED; ${remote ? 'no photo (the web app sets it)' : 'an optional avatarPath (a local photo shown on the persona card, sent by signed upload)'}. update: only the given fields change (identityCard sets or, with null, removes the identity card; see persona_media (action: get_card and render_prompt)). delete: preview first, then confirm with the token. set_pipeline: replace that pipeline's graph; pipeline, name and isDefault create or rename it. Node types are ideas, script, generate, review, edit, custom, human_approval and schedule; a custom node needs config.label, and a config also takes label, instructions and routine ({kind:'queue'} or {kind:'daily', at:'HH:MM', count}). A new version is stored and items already in flight keep the version they started on. To read personas, use personas (action: list, get or get_pipeline). ${POINTER_PERSONA_ACCOUNTS}`,
      offeredSpecs(PERSONAS_WRITE_SPECS, options),
    ),
    PERSONAS_WRITE_SPECS,
    titled(DESTRUCTIVE, 'Create and manage personas'),
    {
      create: withRecipeNudge(session, 'personas_create', async (args) => handleCreatePersona(client, remote ? CreatePersonaRemoteSchema.parse(args) : CreatePersonaSchema.parse(args))),
      update: (args) => withPersona(client, args, (resolved) => handleUpdatePersona(client, remote ? UpdatePersonaRemoteSchema.parse(resolved) : resolved)),
      delete: (args) => withPersona(client, args, (resolved) => handlePersonaDelete(client, resolved)),
      set_pipeline: (args) => withPersona(client, args, (resolved) => handleLibraryCall(
        () => writePersonaPipeline(
          client,
          resolved.personaId,
          { nodes: resolved.nodes, edges: resolved.edges },
          { pipeline: resolved.pipeline, name: resolved.name, isDefault: resolved.isDefault },
        ),
        'saving persona pipeline',
      )),
    },
    { ...options, movedActions: movedTo('personas', PERSONAS_READ_SPECS) },
  );
}

const MEDIA_SPECS = {
  get_card: personaRefShape(GetCardShape),
  render_prompt: personaRefShape(RenderPromptShape),
};

export function registerPersonaMediaTools(server: McpServer, client: PostEngineerClient): void {
  registerActionTool(
    server,
    'persona_media',
    actionDescription(
      `A persona's identity card, read-only. get_card: the persona's identity card (set with personas_write (action: update) identityCard), or null. render_prompt: renders a deterministic image-edit prompt from the card plus a scene (style, outfit, pose, setting, lighting, framing) and returns { prompt, suggestedDescription }; it is advice for YOUR image tool, nothing is generated or stored. The card describes a real person's physical traits: nude or sexualised clothing is rejected, and the server cannot police what your image tool makes. The card is set with personas_write (action: update) identityCard.`,
      MEDIA_SPECS,
    ),
    MEDIA_SPECS,
    titled(READ_ONLY_LOCAL, "Read a persona's identity card"),
    {
      get_card: (args) => withPersona(client, args, (resolved) => handleGetPersonaCard(client, resolved)),
      render_prompt: (args) => withPersona(client, args, (resolved) => handleRenderPersonaPrompt(client, resolved)),
    },
  );
}
