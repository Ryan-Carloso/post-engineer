import {
  PERSONA_PERSONALITY_AUTHORS,
  PERSONA_PERSONALITY_EVIDENCE_MAX_POSTS,
  PERSONA_PERSONALITY_FIELD_LAYERS,
  PERSONA_PERSONALITY_FIELDS_BY_TEST_VARIABLE,
  PERSONA_PERSONALITY_LAYERS,
  PERSONA_PERSONALITY_PROPOSAL_CATCHPHRASES_MAX,
  PERSONA_PERSONALITY_PROPOSAL_DECIDERS,
  PERSONA_PERSONALITY_PROPOSAL_MAX_FIELDS,
  PERSONA_PERSONALITY_PROPOSAL_MAX_ITEM_CHANGES,
  PERSONA_PERSONALITY_PROPOSAL_MAX_NEW_CATCHPHRASES,
  PERSONA_PERSONALITY_PROPOSAL_STATUSES,
  PERSONA_PERSONALITY_REASON_MAX_LENGTH,
  PERSONA_PERSONALITY_VERSIONS_MAX_LIMIT,
  PERSONALITY_MARKDOWN_MAX_BYTES,
} from '../../../shared/contracts/persona-personality-limits.ts';
import { COMPARISON_LABELS } from '../../../shared/contracts/experiment-tests-limits.ts';

export function personaPersonalityOperationSchemas({ success, object, str }) {
  const nullableStr = { ...str, nullable: true };
  const markdown = { type: 'string', maxLength: PERSONALITY_MARKDOWN_MAX_BYTES, description: `The full personality markdown, at most ${PERSONALITY_MARKDOWN_MAX_BYTES} UTF-8 bytes.` };
  const version = { type: 'integer', minimum: 1, nullable: true };
  const reason = {
    type: 'string',
    minLength: 1,
    maxLength: PERSONA_PERSONALITY_REASON_MAX_LENGTH,
    description: 'Optional single line saying why the personality changed, kept with the version. Not allowed when clearing.',
  };
  return {
    'GET /api/persona/personality': {
      description: 'Reads the personality markdown of one persona and its current version. It is never part of the persona list.',
      query: [{ name: 'personaId', required: true }],
      response: success({ personalityMarkdown: markdown, personalityUpdatedAt: nullableStr, version }),
      extraResponses: { 403: 'A persona-scoped API key that does not include this persona.' },
    },
    'GET /api/persona/personality/versions': {
      description: 'Lists the saved versions of one persona personality, newest first, each with its markdown, author, reason and evidence posts.',
      query: [
        { name: 'personaId', required: true },
        { name: 'limit', required: false, description: `1 to ${PERSONA_PERSONALITY_VERSIONS_MAX_LIMIT}, default 20.` },
        { name: 'before', required: false, description: 'nextBefore of the previous page.' },
      ],
      response: success({
        versions: {
          type: 'array',
          items: object(
            {
              version: { type: 'integer', minimum: 1 },
              author: { type: 'string', enum: [...PERSONA_PERSONALITY_AUTHORS] },
              reason: nullableStr,
              evidencePostIds: { type: 'array', items: str, maxItems: PERSONA_PERSONALITY_EVIDENCE_MAX_POSTS, nullable: true },
              restoredFrom: { type: 'integer', nullable: true },
              createdAt: str,
              markdown,
            },
            ['version', 'author', 'reason', 'evidencePostIds', 'restoredFrom', 'createdAt', 'markdown'],
          ),
        },
        nextBefore: { type: 'integer', nullable: true, description: 'Pass as before for the next page; null on the last page.' },
      }),
      extraResponses: { 403: 'A persona-scoped API key that does not include this persona.' },
    },
    'POST /api/persona/personality/proposals': {
      description: `Proposes a change to the persona personality backed by a finished test of the persona labelled clear; one test backs one proposal. markdown is the complete proposed personality.md; a section changes at most ${PERSONA_PERSONALITY_PROPOSAL_MAX_FIELDS} fields, a list section may add or remove at most ${PERSONA_PERSONALITY_PROPOSAL_MAX_ITEM_CHANGES} items, at most ${PERSONA_PERSONALITY_PROPOSAL_MAX_NEW_CATCHPHRASES} new catchphrase while keeping at most ${PERSONA_PERSONALITY_PROPOSAL_CATCHPHRASES_MAX}. Core fields (${Object.keys(PERSONA_PERSONALITY_FIELD_LAYERS).filter((field) => PERSONA_PERSONALITY_FIELD_LAYERS[field] === 'core').join(', ')}) wait for the owner; a change that only sets list items its test variable backs (${Object.entries(PERSONA_PERSONALITY_FIELDS_BY_TEST_VARIABLE).map(([variable, fields]) => `${variable}: ${fields.length === 0 ? 'none' : fields.join(', ')}`).join('; ')}) is saved at once as a new version authored by agent, and any other change waits for the owner.`,
      request: {
        ...object(
          {
            personaId: str,
            experimentId: { type: 'string', format: 'uuid' },
            markdown,
          },
          ['personaId', 'experimentId', 'markdown'],
        ),
        additionalProperties: false,
      },
      response: success({
        proposal: object(
          {
            id: str,
            personaId: str,
            experimentId: str,
            layer: { type: 'string', enum: [...PERSONA_PERSONALITY_LAYERS] },
            status: { type: 'string', enum: [...PERSONA_PERSONALITY_PROPOSAL_STATUSES] },
            reason: str,
            decidedBy: { type: 'string', enum: [...PERSONA_PERSONALITY_PROPOSAL_DECIDERS], nullable: true },
            appliedVersion: { type: 'integer', nullable: true },
            createdAt: str,
            decidedAt: nullableStr,
            fields: { type: 'array', items: object({ field: str, layer: str, before: {}, after: {} }, ['field', 'layer', 'before', 'after']) },
            test: object(
              { id: str, hypothesis: str, label: { type: 'string', enum: [...COMPARISON_LABELS] }, winner: nullableStr, pairs: { type: 'integer' }, postsA: { type: 'integer' }, postsB: { type: 'integer' }, difference: { type: 'number', nullable: true } },
              ['id', 'hypothesis', 'label', 'winner', 'pairs', 'postsA', 'postsB', 'difference'],
            ),
          },
          ['id', 'personaId', 'experimentId', 'layer', 'status', 'reason', 'decidedBy', 'appliedVersion', 'createdAt', 'decidedAt', 'fields', 'test'],
        ),
      }),
      extraResponses: {
        201: 'Proposal created.',
        400: 'Invalid input, a test that is not a finished clear test of this persona, or a change over the bounds.',
        403: 'A persona-scoped API key that does not include this persona.',
        404: 'Persona not found.',
        409: 'The test already backs a proposal (PERSONA_PERSONALITY_PROPOSAL_TEST_USED).',
      },
    },
    'PUT /api/persona/personality': {
      description:
        'Replaces the who-persona-is markdown of one persona and keeps the previous version: every changed save becomes a new numbered immutable R2 version, authored by agent for an API key or OAuth app and by owner for the web session. An identical save with no reason keeps the current version. writeId makes retries idempotent. expectedVersion, when sent, must match the current version (null when none is saved yet) or the save is refused with 409; omit it to save without that check. A direct API-key/OAuth set that changes a core section is refused naming propose.',
      request: {
        ...object(
          {
            personaId: str,
            markdown,
            reason,
            writeId: { ...str, format: 'uuid' },
            expectedVersion: { type: 'integer', minimum: 1, nullable: true },
          },
          ['personaId', 'markdown', 'writeId'],
        ),
        additionalProperties: false,
      },
      response: success({ personalityMarkdown: markdown, personalityUpdatedAt: nullableStr, version: { type: 'integer', minimum: 1 } }),
      extraResponses: {
        403: 'A persona-scoped API key that does not include this persona.',
        409: 'The personality changed since the version was read, or a direct machine set changed a core section.',
      },
    },
  };
}
