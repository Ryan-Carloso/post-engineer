import {
  PERSONA_BIBLE_ITEM_MAX_LENGTH,
  PERSONA_BIBLE_LIST_FIELDS,
  PERSONA_BIBLE_LIST_MAX_ITEMS,
  PERSONA_BIBLE_MAX_BYTES,
  PERSONA_BIBLE_REASON_MAX_LENGTH,
  PERSONA_BIBLE_TEXT_FIELDS,
  PERSONA_BIBLE_TEXT_MAX_LENGTH,
  PERSONA_BIBLE_VERSION,
} from '../../../shared/contracts/persona-bible-limits.ts';

const text = { type: 'string', minLength: 1, maxLength: PERSONA_BIBLE_TEXT_MAX_LENGTH };
const list = {
  type: 'array',
  minItems: 1,
  maxItems: PERSONA_BIBLE_LIST_MAX_ITEMS,
  items: { type: 'string', minLength: 1, maxLength: PERSONA_BIBLE_ITEM_MAX_LENGTH },
};

const bible = {
  type: 'object',
  properties: {
    version: { type: 'integer', enum: [PERSONA_BIBLE_VERSION] },
    ...Object.fromEntries(PERSONA_BIBLE_TEXT_FIELDS.map((name) => [name, text])),
    ...Object.fromEntries(PERSONA_BIBLE_LIST_FIELDS.map((name) => [name, list])),
  },
  required: ['version'],
  additionalProperties: false,
  nullable: true,
  description: `Who the persona is: summary, backstory, audience, tone, notes (free text) and values, catchphrases, avoid, pillars, exampleHooks (lists of single lines). At most ${PERSONA_BIBLE_MAX_BYTES} bytes. null when nobody wrote one yet.`,
};

export function personaBibleOperationSchemas({ success, object, str }) {
  const bibleUpdatedAt = { ...str, nullable: true, description: 'When the bible was last saved (ISO 8601), or null.' };
  const reason = {
    type: 'string',
    minLength: 1,
    maxLength: PERSONA_BIBLE_REASON_MAX_LENGTH,
    description: 'Optional single line saying why the bible changed, kept with the version. Not allowed when clearing.',
  };
  const version = {
    type: 'integer',
    minimum: 1,
    nullable: true,
    description: 'The version now holding this bible, or null when the bible was cleared. An identical save with no reason keeps the newest version instead of creating one.',
  };
  return {
    'GET /api/persona/bible': {
      description: 'Reads the bible of one persona. It is never part of the persona list.',
      query: [{ name: 'personaId', required: true }],
      response: success({ bible, bibleUpdatedAt }),
      extraResponses: { 403: 'A persona-scoped API key that does not include this persona.' },
    },
    'PUT /api/persona/bible': {
      description:
        'Replaces the whole bible of one persona and keeps the old one: a changed save becomes a new numbered version, authored by agent for an API key or OAuth app and by owner for the web session; an identical save with no reason keeps the newest version. Send null, or a bible with only version, to clear it; a clear keeps the history and writes no version.',
      request: { ...object({ personaId: str, bible, reason }, ['personaId', 'bible']), additionalProperties: false },
      response: success({ bible, bibleUpdatedAt, version }),
      extraResponses: { 403: 'A persona-scoped API key that does not include this persona.' },
    },
  };
}
