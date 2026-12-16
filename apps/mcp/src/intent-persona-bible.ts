import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, movedTo, registerActionTool } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { getPersonaBible, setPersonaBible } from './client-persona-bible.js';
import {
  PERSONA_BIBLE_ITEM_MAX_LENGTH,
  PERSONA_BIBLE_LIST_MAX_ITEMS,
  PERSONA_BIBLE_MAX_BYTES,
  PERSONA_BIBLE_TEXT_MAX_LENGTH,
  PERSONA_BIBLE_VERSION,
  PersonaBibleSchema,
} from './contracts/persona-bible.js';
import { personaRefShape, withPersona } from './refs.js';
import { READ_ONLY_LOCAL, DESTRUCTIVE_LOCAL_IDEMPOTENT, titled } from './tool-annotations.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

const TEXT = `one text of at most ${PERSONA_BIBLE_TEXT_MAX_LENGTH} characters (line breaks allowed)`;
const LIST = `a list of 1 to ${PERSONA_BIBLE_LIST_MAX_ITEMS} single-line items of at most ${PERSONA_BIBLE_ITEM_MAX_LENGTH} characters`;

const PersonaBibleField = z
  .unknown()
  .pipe(PersonaBibleSchema.nullable())
  .meta({
    type: ['object', 'null'],
    properties: {
      version: { type: 'integer', enum: [PERSONA_BIBLE_VERSION] },
      summary: { type: 'string', description: `Who the persona is, in one or two sentences: ${TEXT}.` },
      backstory: { type: 'string', description: `Origin story and life context the content may draw on: ${TEXT}.` },
      audience: { type: 'string', description: `Who the content speaks to: ${TEXT}.` },
      tone: { type: 'string', description: `How the persona talks (register, rhythm, humour, slang): ${TEXT}.` },
      notes: { type: 'string', description: `Anything else a writer must know: ${TEXT}.` },
      values: { type: 'array', items: { type: 'string' }, description: `What the persona believes in: ${LIST}.` },
      catchphrases: { type: 'array', items: { type: 'string' }, description: `Phrases the persona says often: ${LIST}.` },
      avoid: { type: 'array', items: { type: 'string' }, description: `Topics, words or claims the persona never uses: ${LIST}.` },
      pillars: { type: 'array', items: { type: 'string' }, description: `The recurring content themes: ${LIST}.` },
      exampleHooks: { type: 'array', items: { type: 'string' }, description: `Opening lines in the persona's voice: ${LIST}.` },
    },
    required: ['version'],
    description: `The whole persona bible, at most ${PERSONA_BIBLE_MAX_BYTES} bytes, or null to clear it. Every field except version is optional, an unknown key is rejected, and a bible with only version clears it too.`,
  });

const BIBLE_READ_SPECS = {
  get: personaRefShape({}),
};

const BIBLE_WRITE_SPECS = {
  set: personaRefShape({ bible: PersonaBibleField }),
};

async function handleGetBible(client: PostEngineerClient, args: { personaId: string }): Promise<McpToolResponse> {
  return handleLibraryCall('persona_bible', 'get', async () => getPersonaBible(client, args.personaId));
}

async function handleSetBible(client: PostEngineerClient, args: { personaId: string; bible: unknown }): Promise<McpToolResponse> {
  return handleLibraryCall('persona_bible_write', 'set', async () =>
    setPersonaBible(client, args.personaId, PersonaBibleSchema.nullable().parse(args.bible)),
  );
}

export function registerPersonaBibleTools(server: McpServer, client: PostEngineerClient): void {
  registerActionTool(
    server,
    'persona_bible',
    actionDescription(
      "Who a persona is, read-only: summary, backstory, audience, tone of voice, values, catchphrases, what to avoid, content pillars and example hooks. get: { bible, bibleUpdatedAt }; bible is null when nobody wrote one yet. Read it before you write a script, caption or prompt for the persona, and follow it. To write the bible, use persona_bible_write.",
      BIBLE_READ_SPECS,
    ),
    BIBLE_READ_SPECS,
    titled(READ_ONLY_LOCAL, 'Read the persona bible'),
    {
      get: (args) => withPersona(client, args, (resolved) => handleGetBible(client, resolved)),
    },
    { movedActions: movedTo('persona_bible_write', BIBLE_WRITE_SPECS) },
  );

  registerActionTool(
    server,
    'persona_bible_write',
    actionDescription(
      "Write who a persona is: summary, backstory, audience, tone of voice, values, catchphrases, what to avoid, content pillars and example hooks. set REPLACES the whole bible, so call persona_bible (action: get) first, change only what the user asked for and send every field you want to keep (null clears it). A person edits the same bible in the web app, so never drop a field you did not mean to change.",
      BIBLE_WRITE_SPECS,
    ),
    BIBLE_WRITE_SPECS,
    titled(DESTRUCTIVE_LOCAL_IDEMPOTENT, 'Replace the persona bible'),
    {
      set: (args) => withPersona(client, args, (resolved) => handleSetBible(client, resolved)),
    },
    { movedActions: movedTo('persona_bible', BIBLE_READ_SPECS) },
  );
}
