import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, movedTo, registerActionTool } from './action-tool.js';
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
import { READ_ONLY_LOCAL, DESTRUCTIVE_LOCAL, titled } from './tool-annotations.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

const MEMORY_ID = z.string().min(1, 'id is required').describe('The memory id (from persona_memory (action: list), persona_memory_write (action: add) or persona_memory (action: context)).');
const KIND = PersonaMemoryKindSchema.describe(
  'learning: something the results taught (what worked or failed). decision: a choice the user made that every agent must follow. note: anything else worth remembering.',
);
const CONTENT = PersonaMemoryContentSchema.describe(
  `One fact in plain words, at most ${PERSONA_MEMORY_CONTENT_MAX_LENGTH} characters. Write it so another agent understands it without this conversation.`,
);
const PINNED = z.boolean().describe('Pinned memories always come first in context and list.');

const MEMORY_READ_SPECS = {
  context: personaRefShape({}),
  list: personaRefShape({
    kind: KIND.optional(),
    limit: z.number().int().min(1).max(PERSONA_MEMORY_LIST_MAX_LIMIT).optional().describe('How many memories to return (default 50).'),
  }),
};

const MEMORY_WRITE_SPECS = {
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

const MEMORY_GUIDE =
  `The voice itself (tone, values, what to avoid) belongs in persona_personality_write, not here. ` +
  `A persona keeps at most ${PERSONA_MEMORY_MAX_PER_PERSONA} memories: delete or merge stale ones with persona_memory_write (action: delete or update).`;

export function registerPersonaMemoryTools(server: McpServer, client: PostEngineerClient): void {
  registerActionTool(
    server,
    'persona_memory',
    actionDescription(
      `Shared memory of a persona, read-only: the same memories for every agent and for the person in the web app. Call context first, before you write a script, caption or prompt for the persona: it returns personalityMarkdown, the ${PERSONA_CONTEXT_MEMORY_LIMIT} newest memories (pinned first) and the ${PERSONA_CONTEXT_POST_LIMIT} most recent posts with views, likes, comments, thumbnail tags, caption and lift, so you do not repeat a topic and you follow what worked. list: the memories, optionally of one kind. To add a memory, use persona_memory_write; check list first so you do not add a duplicate. ${MEMORY_GUIDE}`,
      MEMORY_READ_SPECS,
    ),
    MEMORY_READ_SPECS,
    titled(READ_ONLY_LOCAL, 'Read persona memory'),
    {
      context: (args) =>
        withPersona(client, args, (resolved) =>
          handleLibraryCall('persona_memory', 'context', () => getPersonaContext(client, resolved.personaId)),
        ),
      list: (args) =>
        withPersona(client, args, (resolved: { personaId: string; kind?: PersonaMemoryKind; limit?: number }) =>
          handleLibraryCall('persona_memory', 'list', () =>
            listPersonaMemories(client, resolved.personaId, { kind: resolved.kind, limit: resolved.limit }),
          ),
        ),
    },
    { movedActions: movedTo('persona_memory_write', MEMORY_WRITE_SPECS) },
  );

  registerActionTool(
    server,
    'persona_memory_write',
    actionDescription(
      `Add, change and delete the shared memory of a persona. After a run, add one memory per new thing learned or decided, and keep each memory to one fact. To change an old memory, update it instead of adding a copy. To read the memory, use persona_memory (action: context or list). ${MEMORY_GUIDE}`,
      MEMORY_WRITE_SPECS,
    ),
    MEMORY_WRITE_SPECS,
    titled(DESTRUCTIVE_LOCAL, 'Manage persona memory'),
    {
      add: (args) =>
        withPersona(
          client,
          args,
          (resolved: { personaId: string; kind: PersonaMemoryKind; content: string; source?: string; pinned?: boolean }) =>
            handleLibraryCall('persona_memory_write', 'add', () =>
              addPersonaMemory(client, {
                personaId: resolved.personaId,
                kind: resolved.kind,
                content: resolved.content,
                source: resolved.source ?? 'agent',
                ...(resolved.pinned === undefined ? {} : { pinned: resolved.pinned }),
              }),
            ),
        ),
      update: (args: { id: string; kind?: PersonaMemoryKind; content?: string; pinned?: boolean }): Promise<McpToolResponse> => {
        const { id, ...changes } = args;
        return handleLibraryCall('persona_memory_write', 'update', () => updatePersonaMemory(client, id, changes));
      },
      delete: (args: { id: string }): Promise<McpToolResponse> =>
        handleLibraryCall('persona_memory_write', 'delete', () => deletePersonaMemory(client, args.id)),
    },
    { movedActions: movedTo('persona_memory', MEMORY_READ_SPECS) },
  );
}
