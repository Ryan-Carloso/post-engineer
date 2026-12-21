import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, movedTo, registerActionTool } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { getPersonaPersonality, listPersonaPersonalityVersions, proposePersonaPersonalityChange, setPersonaPersonality } from './client-persona-personality.js';
import { getPersonaContext } from './client-persona-context.js';
import {
  PERSONA_PERSONALITY_REASON_MAX_LENGTH,
  PERSONA_PERSONALITY_VERSIONS_MAX_LIMIT,
  PersonaPersonalityReasonSchema,
} from './contracts/persona-personality.js';
import { PERSONALITY_MARKDOWN_MAX_BYTES } from './contracts/persona-personality-markdown.js';
import { personaRefShape, withPersona } from './refs.js';
import { READ_ONLY_LOCAL, DESTRUCTIVE_LOCAL, titled } from './tool-annotations.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

const MarkdownField = z
  .string()
  .refine((value) => new TextEncoder().encode(value).length <= PERSONALITY_MARKDOWN_MAX_BYTES, {
    message: `at most ${PERSONALITY_MARKDOWN_MAX_BYTES} bytes`,
  })
  .describe(
    `Personality markdown, at most ${PERSONALITY_MARKDOWN_MAX_BYTES} bytes: "# Personality", ## sections (Summary, Backstory, Audience, Tone, Values, Catchphrases, Avoid, Pillars, Example hooks, Notes, Learnings); lists use "- item" bullets. Title-only clears.`,
  );

const PERSONALITY_READ_SPECS = {
  get: personaRefShape({}),
  context: personaRefShape({}),
  history: personaRefShape({
    limit: z.number().int().min(1).max(PERSONA_PERSONALITY_VERSIONS_MAX_LIMIT).optional().describe('Page size.'),
    before: z.number().int().min(2).optional().describe('Previous nextBefore.'),
  }),
};

const PERSONALITY_WRITE_SPECS = {
  set: personaRefShape({
    markdown: MarkdownField,
    reason: PersonaPersonalityReasonSchema.optional().describe(`Why (history), max ${PERSONA_PERSONALITY_REASON_MAX_LENGTH} chars.`),
  }),
  propose: personaRefShape({
    experimentId: z.string().uuid().describe('A clear finished test of this persona.'),
    markdown: MarkdownField,
  }),
};

async function handleGetPersonality(client: PostEngineerClient, args: { personaId: string }): Promise<McpToolResponse> {
  return handleLibraryCall('persona_personality', 'get', async () => getPersonaPersonality(client, args.personaId));
}

async function handlePersonalityContext(client: PostEngineerClient, args: { personaId: string }): Promise<McpToolResponse> {
  return handleLibraryCall('persona_personality', 'context', async () => getPersonaContext(client, args.personaId));
}

async function handlePersonalityHistory(client: PostEngineerClient, args: { personaId: string; limit?: number; before?: number }): Promise<McpToolResponse> {
  return handleLibraryCall('persona_personality', 'history', async () => listPersonaPersonalityVersions(client, args));
}

async function handleSetPersonality(client: PostEngineerClient, args: { personaId: string; markdown: string; reason?: string }): Promise<McpToolResponse> {
  return handleLibraryCall('persona_personality_write', 'set', async () =>
    setPersonaPersonality(client, args.personaId, args.markdown, args.reason),
  );
}

async function handleProposePersonality(client: PostEngineerClient, args: { personaId: string; experimentId: string; markdown: string }): Promise<McpToolResponse> {
  return handleLibraryCall('persona_personality_write', 'propose', async () =>
    proposePersonaPersonalityChange(client, { personaId: args.personaId, experimentId: args.experimentId, markdown: args.markdown }),
  );
}

export function registerPersonaPersonalityTools(server: McpServer, client: PostEngineerClient): void {
  registerActionTool(
    server,
    'persona_personality',
    actionDescription(
      "Who a persona is, read-only. get: { personalityMarkdown, personalityUpdatedAt }; markdown has # Personality then ## sections (Summary, Backstory, Audience, Tone, Values, Catchphrases, Avoid, Pillars, Example hooks, Notes, Learnings), lists as bullets. context: the same personalityMarkdown plus the persona name and the 10 most recent posts with views, likes, comments, thumbnail tags, caption and lift — call it first before you write a script, caption or prompt for the persona, follow what worked and do not repeat a topic. history: past versions, each with markdown. To write, use persona_personality_write.",
      PERSONALITY_READ_SPECS,
    ),
    PERSONALITY_READ_SPECS,
    titled(READ_ONLY_LOCAL, 'Read the persona personality'),
    {
      get: (args) => withPersona(client, args, (resolved) => handleGetPersonality(client, resolved)),
      context: (args) => withPersona(client, args, (resolved) => handlePersonalityContext(client, resolved)),
      history: (args) => withPersona(client, args, (resolved) => handlePersonalityHistory(client, resolved)),
    },
    { movedActions: movedTo('persona_personality_write', PERSONALITY_WRITE_SPECS) },
  );

  registerActionTool(
    server,
    'persona_personality_write',
    actionDescription(
      "Write who a persona is. set REPLACES the whole personality: call persona_personality (action: get) first and send complete markdown; title-only clears and takes no reason. Direct set cannot change core sections (summary, backstory, audience, values, avoid): use propose. propose sends the full proposed markdown cited by a clear finished test; only backed style list items apply at once, the rest waits for the owner.",
      PERSONALITY_WRITE_SPECS,
    ),
    PERSONALITY_WRITE_SPECS,
    titled(DESTRUCTIVE_LOCAL, 'Write or propose the persona personality'),
    {
      set: (args) => withPersona(client, args, (resolved) => handleSetPersonality(client, resolved)),
      propose: (args) => withPersona(client, args, (resolved) => handleProposePersonality(client, resolved)),
    },
    { movedActions: movedTo('persona_personality', PERSONALITY_READ_SPECS) },
  );
}
