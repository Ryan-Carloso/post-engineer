import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, movedTo, registerActionTool } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { getPersonaPersonality, listPersonaPersonalityVersions, proposePersonaPersonalityChange, setPersonaPersonality } from './client-persona-personality.js';
import {
  PERSONA_PERSONALITY_REASON_MAX_LENGTH,
  PERSONA_PERSONALITY_VERSIONS_MAX_LIMIT,
  PersonaPersonalityReasonSchema,
} from './contracts/persona-personality.js';
import { PERSONALITY_MARKDOWN_MAX_BYTES } from './contracts/persona-personality-markdown.js';
import { personaRefShape, withPersona } from './refs.js';
import { READ_ONLY_LOCAL, DESTRUCTIVE_LOCAL, titled } from './tool-annotations.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

const withinByteCap = (value: string): boolean =>
  new TextEncoder().encode(value).length <= PERSONALITY_MARKDOWN_MAX_BYTES;
const byteCapMessage = { message: `at most ${PERSONALITY_MARKDOWN_MAX_BYTES} bytes` };

const MarkdownField = z
  .string()
  .refine(withinByteCap, byteCapMessage)
  .describe(
    `Markdown, max ${PERSONALITY_MARKDOWN_MAX_BYTES} bytes: "# Personality" + ## sections as in get; "- item" bullets. Title-only clears.`,
  );

const ProposedMarkdownField = z
  .string()
  .min(1, 'a proposal cannot clear the whole personality')
  .refine(withinByteCap, byteCapMessage)
  .describe(`Max ${PERSONALITY_MARKDOWN_MAX_BYTES} bytes; not title-only.`);

const PERSONALITY_READ_SPECS = {
  get: personaRefShape({}),
  history: personaRefShape({
    limit: z.number().int().min(1).max(PERSONA_PERSONALITY_VERSIONS_MAX_LIMIT).optional().describe('Page size.'),
    before: z.number().int().min(2).optional().describe('Previous nextBefore.'),
  }),
};

const PERSONALITY_WRITE_SPECS = {
  set: personaRefShape({
    markdown: MarkdownField,
    reason: PersonaPersonalityReasonSchema.optional().describe(`Why, max ${PERSONA_PERSONALITY_REASON_MAX_LENGTH} chars.`),
    expectedVersion: z.number().int().positive().nullable().optional().describe('From get; null if none.'),
  }),
  propose: personaRefShape({
    experimentId: z.string().uuid().describe('Clear finished test of this persona.'),
    markdown: ProposedMarkdownField,
  }),
};

async function handleGetPersonality(client: PostEngineerClient, args: { personaId: string }): Promise<McpToolResponse> {
  return handleLibraryCall('persona_personality', 'get', async () => getPersonaPersonality(client, args.personaId));
}

async function handlePersonalityHistory(client: PostEngineerClient, args: { personaId: string; limit?: number; before?: number }): Promise<McpToolResponse> {
  return handleLibraryCall('persona_personality', 'history', async () => listPersonaPersonalityVersions(client, args));
}

async function handleSetPersonality(
  client: PostEngineerClient,
  args: { personaId: string; markdown: string; reason?: string; expectedVersion?: number | null },
): Promise<McpToolResponse> {
  return handleLibraryCall('persona_personality_write', 'set', async () =>
    setPersonaPersonality(client, args.personaId, args.markdown, args.reason, args.expectedVersion),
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
      "Who a persona is, read-only. get: { personalityMarkdown, personalityUpdatedAt, version }; markdown has # Personality then ## sections (Summary, Backstory, Audience, Tone, Values, Catchphrases, Avoid, Pillars, Example hooks, Notes), bulleted lists. Read before writing for the persona; follow it. history: past versions with markdown. To write, use persona_personality_write.",
      PERSONALITY_READ_SPECS,
    ),
    PERSONALITY_READ_SPECS,
    titled(READ_ONLY_LOCAL, 'Read the persona personality'),
    {
      get: (args) => withPersona(client, args, (resolved) => handleGetPersonality(client, resolved)),
      history: (args) => withPersona(client, args, (resolved) => handlePersonalityHistory(client, resolved)),
    },
    { movedActions: movedTo('persona_personality_write', PERSONALITY_WRITE_SPECS) },
  );

  registerActionTool(
    server,
    'persona_personality_write',
    actionDescription(
      "set REPLACES the whole personality: call persona_personality (action: get) first; send full markdown, expectedVersion=its version/null; title-only clears, no reason. Set cannot change core sections (summary, backstory, audience, values, avoid): use propose. propose: full markdown from a clear finished test; only backed style list items apply at once, rest waits for owner.",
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
