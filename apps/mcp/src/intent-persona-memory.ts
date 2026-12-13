import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, actionShape, byAction } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import {
  addPersonaMemory,
  deletePersonaMemory,
  getPersonaContext,
  listPersonaMemories,
  updatePersonaMemory,
} from './client-persona-memory.js';
import {
  PERSONA_CONTEXT_MEMORY_LIMIT,
  PERSONA_CONTEXT_POST_LIMIT,
  PERSONA_MEMORY_CONTENT_MAX_LENGTH,
  PERSONA_MEMORY_LIST_MAX_LIMIT,
  PERSONA_MEMORY_MAX_PER_PERSONA,
  PERSONA_MEMORY_SOURCE_MAX_LENGTH,
  PersonaMemoryContentSchema,
  PersonaMemoryKindSchema,
  PersonaMemorySourceSchema,
  type PersonaMemoryKind,
} from './contracts/persona-memory.js';
import { personaRefShape, withPersona } from './refs.js';
import { DESTRUCTIVE, titled } from './tool-annotations.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

const MEMORY_ID = z.string().min(1, 'id is required').describe('The memory id (from persona_memory list, add or context).');
const KIND = PersonaMemoryKindSchema.describe(
  'learning: something the results taught (what worked or failed). decision: a choice the user made that every agent must follow. note: anything else worth remembering.',
);
const CONTENT = PersonaMemoryContentSchema.describe(
  `One fact in plain words, at most ${PERSONA_MEMORY_CONTENT_MAX_LENGTH} characters. Write it so another agent understands it without this conversation.`,
);
const PINNED = z.boolean().describe('Pinned memories always come first in context and list.');

const MEMORY_SPECS = {
  context: personaRefShape({}),
  list: personaRefShape({
    kind: KIND.optional(),
    limit: z.number().int().min(1).max(PERSONA_MEMORY_LIST_MAX_LIMIT).optional().describe('How many memories to return (default 50).'),
  }),
  add: personaRefShape({
    kind: KIND,
    content: CONTENT,
    source: PersonaMemorySourceSchema.optional().describe(
      `Who writes it, at most ${PERSONA_MEMORY_SOURCE_MAX_LENGTH} characters, e.g. "claude-code" or "sonnet-bot". Default: "agent".`,
    ),
    pinned: PINNED.optional(),
  }),
  update: { id: MEMORY_ID, kind: KIND.optional(), content: CONTENT.optional(), pinned: PINNED.optional() },
  delete: { id: MEMORY_ID },
};

const DESCRIPTION = `Shared memory of a persona, the same for every agent and for the person in the web app. Call context first, before you write a script, caption or prompt for the persona: it returns the persona bible, the ${PERSONA_CONTEXT_MEMORY_LIMIT} newest memories (pinned first) and the ${PERSONA_CONTEXT_POST_LIMIT} most recent posts with their views, likes and comments, so you do not repeat a topic and you follow what worked. After a run, add one memory per new thing learned or decided (check list first so you do not add a duplicate; update the old memory instead). Keep each memory to one fact. A persona keeps at most ${PERSONA_MEMORY_MAX_PER_PERSONA} memories: delete or merge stale ones. The voice itself (tone, values, what to avoid) belongs in persona_bible, not here.`;

export function registerPersonaMemoryTools(server: McpServer, client: PostEngineerClient): void {
  server.tool(
    'persona_memory',
    actionDescription(DESCRIPTION, MEMORY_SPECS),
    actionShape(MEMORY_SPECS),
    titled(DESTRUCTIVE, 'Read and manage persona memory'),
    byAction(
      {
        context: (args) =>
          withPersona(client, args, (resolved) =>
            handleLibraryCall(() => getPersonaContext(client, resolved.personaId), 'getting persona context'),
          ),
        list: (args) =>
          withPersona(client, args, (resolved: { personaId: string; kind?: PersonaMemoryKind; limit?: number }) =>
            handleLibraryCall(
              () => listPersonaMemories(client, resolved.personaId, { kind: resolved.kind, limit: resolved.limit }),
              'listing persona memories',
            ),
          ),
        add: (args) =>
          withPersona(
            client,
            args,
            (resolved: { personaId: string; kind: PersonaMemoryKind; content: string; source?: string; pinned?: boolean }) =>
              handleLibraryCall(
                () =>
                  addPersonaMemory(client, {
                    personaId: resolved.personaId,
                    kind: resolved.kind,
                    content: resolved.content,
                    source: resolved.source ?? 'agent',
                    ...(resolved.pinned === undefined ? {} : { pinned: resolved.pinned }),
                  }),
                'adding persona memory',
              ),
          ),
        update: (args: { id: string; kind?: PersonaMemoryKind; content?: string; pinned?: boolean }): Promise<McpToolResponse> => {
          const { id, ...changes } = args;
          return handleLibraryCall(() => updatePersonaMemory(client, id, changes), 'updating persona memory');
        },
        delete: (args: { id: string }): Promise<McpToolResponse> =>
          handleLibraryCall(() => deletePersonaMemory(client, args.id), 'deleting persona memory'),
      },
      MEMORY_SPECS,
      'persona_memory',
    ),
  );
}
