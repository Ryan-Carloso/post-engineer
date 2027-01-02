import {
  PERSONA_BIBLE_AUTHORS,
  PERSONA_BIBLE_EVIDENCE_MAX_POSTS,
  PERSONA_BIBLE_FIELD_LAYERS,
  PERSONA_BIBLE_FIELDS_BY_TEST_VARIABLE,
  PERSONA_BIBLE_ITEM_MAX_LENGTH,
  PERSONA_BIBLE_LAYERS,
  PERSONA_BIBLE_LIST_FIELDS,
  PERSONA_BIBLE_LIST_MAX_ITEMS,
  PERSONA_BIBLE_MAX_BYTES,
  PERSONA_BIBLE_PROPOSAL_CATCHPHRASES_MAX,
  PERSONA_BIBLE_PROPOSAL_DECIDERS,
  PERSONA_BIBLE_PROPOSAL_MAX_FIELDS,
  PERSONA_BIBLE_PROPOSAL_MAX_ITEM_CHANGES,
  PERSONA_BIBLE_PROPOSAL_MAX_NEW_CATCHPHRASES,
  PERSONA_BIBLE_PROPOSAL_STATUSES,
  PERSONA_BIBLE_REASON_MAX_LENGTH,
  PERSONA_BIBLE_TEXT_FIELDS,
  PERSONA_BIBLE_TEXT_MAX_LENGTH,
  PERSONA_BIBLE_VERSION,
  PERSONA_BIBLE_VERSION_ORIGINS,
  PERSONA_BIBLE_VERSIONS_MAX_LIMIT,
} from '../../../shared/contracts/persona-bible-limits.ts';
import { COMPARISON_LABELS } from '../../../shared/contracts/experiment-tests-limits.ts';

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
      description: 'Reads the personality of one persona as the stored bible object. It is never part of the persona list.',
      query: [{ name: 'personaId', required: true }],
      response: success({ bible, bibleUpdatedAt }),
    },
    'GET /api/persona/bible/versions': {
      description: 'Lists the saved versions of one persona bible, newest first, with who wrote each, the reason and the evidence posts.',
      query: [
        { name: 'personaId', required: true },
        { name: 'limit', required: false, description: `1 to ${PERSONA_BIBLE_VERSIONS_MAX_LIMIT}, default 20.` },
        { name: 'before', required: false, description: 'nextBefore of the previous page.' },
      ],
      response: success({
        versions: {
          type: 'array',
          items: object(
            {
              version: { type: 'integer', minimum: 1 },
              author: { type: 'string', enum: [...PERSONA_BIBLE_AUTHORS] },
              origin: { type: 'string', enum: [...PERSONA_BIBLE_VERSION_ORIGINS], description: 'Where this version came from, set by the server: direct (written straight to the bible), proposal_owner (a proposal the owner approved), proposal_auto (a proposal applied automatically from a test) or rollback (a restored older version).' },
              proposalId: { type: 'string', format: 'uuid', nullable: true, description: 'The proposal this version came from; null unless origin is proposal_owner or proposal_auto.' },
              reason: { ...str, nullable: true },
              evidencePostIds: { type: 'array', items: str, maxItems: PERSONA_BIBLE_EVIDENCE_MAX_POSTS, nullable: true },
              restoredFrom: { type: 'integer', nullable: true },
              createdAt: str,
              bible: { ...bible, nullable: false, description: 'The bible saved at this version: summary, backstory, audience, tone, notes (free text) and values, catchphrases, avoid, pillars, exampleHooks (lists of single lines).' },
            },
            ['version', 'author', 'origin', 'proposalId', 'reason', 'evidencePostIds', 'restoredFrom', 'createdAt', 'bible'],
          ),
        },
        nextBefore: { type: 'integer', nullable: true, description: 'Pass as before for the next page; null on the last page.' },
      }),
    },
    'POST /api/persona/bible/proposals': {
      description: `Proposes a change to the persona bible backed by a finished test of the persona labelled clear; one test backs one proposal. changes names 1 to ${PERSONA_BIBLE_PROPOSAL_MAX_FIELDS} bible fields with a new value or null; a list adds or removes at most ${PERSONA_BIBLE_PROPOSAL_MAX_ITEM_CHANGES} items, at most ${PERSONA_BIBLE_PROPOSAL_MAX_NEW_CATCHPHRASES} new catchphrase keeping at most ${PERSONA_BIBLE_PROPOSAL_CATCHPHRASES_MAX}. Core fields (${Object.keys(PERSONA_BIBLE_FIELD_LAYERS).filter((field) => PERSONA_BIBLE_FIELD_LAYERS[field] === 'core').join(', ')}) wait for the owner; a change that only sets list items its test variable backs (${Object.entries(PERSONA_BIBLE_FIELDS_BY_TEST_VARIABLE).map(([variable, fields]) => `${variable}: ${fields.length === 0 ? 'none' : fields.join(', ')}`).join('; ')}) is saved at once as a new version authored by agent, and any other change waits for the owner.`,
      request: {
        ...object(
          {
            personaId: str,
            experimentId: { type: 'string', format: 'uuid' },
            changes: {
              type: 'object',
              minProperties: 1,
              maxProperties: PERSONA_BIBLE_PROPOSAL_MAX_FIELDS,
              properties: {
                ...Object.fromEntries(PERSONA_BIBLE_TEXT_FIELDS.map((name) => [name, { ...text, nullable: true }])),
                ...Object.fromEntries(PERSONA_BIBLE_LIST_FIELDS.map((name) => [name, { ...list, nullable: true }])),
              },
              additionalProperties: false,
            },
          },
          ['personaId', 'experimentId', 'changes'],
        ),
        additionalProperties: false,
      },
      response: success({
        proposal: object(
          {
            id: str,
            personaId: str,
            experimentId: str,
            layer: { type: 'string', enum: [...PERSONA_BIBLE_LAYERS] },
            status: { type: 'string', enum: [...PERSONA_BIBLE_PROPOSAL_STATUSES] },
            reason: str,
            decidedBy: { type: 'string', enum: [...PERSONA_BIBLE_PROPOSAL_DECIDERS], nullable: true },
            appliedVersion: { type: 'integer', nullable: true },
            createdAt: str,
            decidedAt: { ...str, nullable: true },
            fields: { type: 'array', items: object({ field: str, layer: str, before: {}, after: {} }, ['field', 'layer', 'before', 'after']) },
            test: object(
              { id: str, hypothesis: str, label: { type: 'string', enum: [...COMPARISON_LABELS] }, winner: { ...str, nullable: true }, pairs: { type: 'integer' }, postsA: { type: 'integer' }, postsB: { type: 'integer' }, difference: { type: 'number', nullable: true } },
              ['id', 'hypothesis', 'label', 'winner', 'pairs', 'postsA', 'postsB', 'difference'],
            ),
          },
          ['id', 'personaId', 'experimentId', 'layer', 'status', 'reason', 'decidedBy', 'appliedVersion', 'createdAt', 'decidedAt', 'fields', 'test'],
        ),
      }),
      extraResponses: {
        201: 'Proposal created.',
        400: 'Invalid input, a test that is not a finished clear test of this persona, or a change over the bounds.',
        404: 'Persona not found.',
        409: 'The test already backs a proposal (PERSONA_BIBLE_PROPOSAL_TEST_USED).',
      },
    },
    'PUT /api/persona/bible': {
      description:
        'Replaces the whole bible of one persona and keeps the old one: a changed save becomes a new numbered version, authored by agent for an API key or OAuth app and by owner for the web session; an identical save with no reason keeps the newest version. Send null, or a bible with only version, to clear it; a clear keeps the history and writes no version.',
      request: { ...object({ personaId: str, bible, reason }, ['personaId', 'bible']), additionalProperties: false },
      response: success({ bible, bibleUpdatedAt, version }),
    },
  };
}
