import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, movedTo, registerActionTool } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { getPersonaPersonality, listPersonaPersonalityVersions, proposePersonaPersonalityChange, setPersonaPersonality } from './client-persona-personality.js';
import {
  PERSONA_BIBLE_PROPOSAL_MAX_FIELDS,
  PERSONA_BIBLE_REASON_MAX_LENGTH,
  PERSONA_BIBLE_VERSIONS_MAX_LIMIT,
  PersonaBibleChangesSchema,
  PersonaBibleReasonSchema,
} from './contracts/persona-bible.js';
import { PERSONALITY_MARKDOWN_MAX_BYTES } from './contracts/persona-personality-markdown.js';
import { personaRefShape, withPersona } from './refs.js';
import { READ_ONLY_LOCAL, DESTRUCTIVE_LOCAL, titled } from './tool-annotations.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

const BibleChangesField = z
  .unknown()
  .pipe(PersonaBibleChangesSchema)
  .meta({
    type: 'object',
    description: `1-${PERSONA_BIBLE_PROPOSAL_MAX_FIELDS} personality fields set to a new value or null.`,
  });

const PERSONALITY_READ_SPECS = {
  get: personaRefShape({}),
  history: personaRefShape({
    limit: z.number().int().min(1).max(PERSONA_BIBLE_VERSIONS_MAX_LIMIT).optional().describe('Page size.'),
    before: z.number().int().min(2).optional().describe('Previous nextBefore.'),
  }),
};

const PERSONALITY_WRITE_SPECS = {
  set: personaRefShape({
    markdown: z
      .string()
      .refine((value) => new TextEncoder().encode(value).length <= PERSONALITY_MARKDOWN_MAX_BYTES, {
        message: `at most ${PERSONALITY_MARKDOWN_MAX_BYTES} bytes`,
      })
      .describe(
        `Complete personality markdown, at most ${PERSONALITY_MARKDOWN_MAX_BYTES} bytes: "# Personality" then ## sections (Summary, Backstory, Audience, Tone, Values, Catchphrases, Avoid, Pillars, Example hooks, Notes); list sections use "- item" bullets. Title-only clears.`,
      ),
    reason: PersonaBibleReasonSchema.optional().describe(`Why (history), max ${PERSONA_BIBLE_REASON_MAX_LENGTH} chars.`),
  }),
  propose: personaRefShape({
    experimentId: z.string().uuid().describe('A clear finished test of this persona.'),
    changes: BibleChangesField,
  }),
};

async function handleGetPersonality(client: PostEngineerClient, args: { personaId: string }): Promise<McpToolResponse> {
  return handleLibraryCall('persona_personality', 'get', async () => getPersonaPersonality(client, args.personaId));
}

async function handlePersonalityHistory(client: PostEngineerClient, args: { personaId: string; limit?: number; before?: number }): Promise<McpToolResponse> {
  return handleLibraryCall('persona_personality', 'history', async () => listPersonaPersonalityVersions(client, args));
}

async function handleSetPersonality(client: PostEngineerClient, args: { personaId: string; markdown: string; reason?: string }): Promise<McpToolResponse> {
  return handleLibraryCall('persona_personality_write', 'set', async () =>
    setPersonaPersonality(client, args.personaId, args.markdown, args.reason),
  );
}

async function handleProposePersonality(client: PostEngineerClient, args: { personaId: string; experimentId: string; changes: unknown }): Promise<McpToolResponse> {
  return handleLibraryCall('persona_personality_write', 'propose', async () =>
    proposePersonaPersonalityChange(client, { personaId: args.personaId, experimentId: args.experimentId, changes: PersonaBibleChangesSchema.parse(args.changes) }),
  );
}

export function registerPersonaPersonalityTools(server: McpServer, client: PostEngineerClient): void {
  registerActionTool(
    server,
    'persona_personality',
    actionDescription(
      "Who a persona is, read-only. get: { personalityMarkdown, personalityUpdatedAt }; markdown has # Personality then ## sections (Summary, Backstory, Audience, Tone, Values, Catchphrases, Avoid, Pillars, Example hooks, Notes), lists as bullets. Read it before writing for the persona, and follow it. history: past versions, each with markdown. To write, use persona_personality_write.",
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
      "Write who a persona is. set REPLACES the whole personality: call persona_personality (action: get) first and send complete markdown; title-only clears and takes no reason. propose: a small change cited by a clear test; only backed style list sections apply at once (hook: exampleHooks, catchphrases; title: exampleHooks, pillars), the rest waits for the owner.",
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
