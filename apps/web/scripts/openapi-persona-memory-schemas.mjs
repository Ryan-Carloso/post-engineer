import {
  PERSONA_CONTEXT_DESCRIPTION_MAX_CHARS,
  PERSONA_CONTEXT_LIFT_BASELINE_POSTS,
  PERSONA_CONTEXT_LIFT_MIN_OTHERS,
  PERSONA_CONTEXT_LIFT_WINDOW,
  PERSONA_CONTEXT_MEMORY_LIMIT,
  PERSONA_CONTEXT_POST_LIMIT,
  PERSONA_CONTEXT_SPOKEN_TEXT_MAX_CHARS,
  PERSONA_MEMORY_CONTENT_MAX_LENGTH,
  PERSONA_MEMORY_KINDS,
  PERSONA_MEMORY_LIST_MAX_LIMIT,
  PERSONA_MEMORY_MAX_PER_PERSONA,
  PERSONA_MEMORY_SOURCE_MAX_LENGTH,
} from '../../../shared/contracts/persona-memory-limits.ts';
import { thumbnailTagsSchema } from './openapi-thumbnail-tags-schemas.mjs';

const kind = {
  type: 'string',
  enum: [...PERSONA_MEMORY_KINDS],
  description: 'learning: what the results taught. decision: a choice the user made. note: anything else.',
};
const content = { type: 'string', minLength: 1, maxLength: PERSONA_MEMORY_CONTENT_MAX_LENGTH };
const source = {
  type: 'string',
  minLength: 1,
  maxLength: PERSONA_MEMORY_SOURCE_MAX_LENGTH,
  description: 'Who wrote it, e.g. "claude-code". Default: "web" in the browser, "agent" for an API key or OAuth caller.',
};
const pinned = { type: 'boolean', description: 'Pinned memories come first.' };
const scopeDenied = { 403: 'A persona-scoped API key that does not include this persona.' };

export function personaMemoryOperationSchemas({ success, object, str }) {
  const nullableStr = { ...str, nullable: true };
  const nullableNumber = { type: 'number', nullable: true };
  const memory = object(
    { id: str, personaId: str, kind, content: str, source: str, pinned, createdAt: str, updatedAt: str },
    ['id', 'personaId', 'kind', 'content', 'source', 'pinned', 'createdAt', 'updatedAt'],
  );
  const memories = { type: 'array', items: memory };
  const post = object(
    {
      id: str,
      title: nullableStr,
      status: str,
      slotAt: nullableStr,
      publishedAt: nullableStr,
      views: nullableNumber,
      likes: nullableNumber,
      comments: nullableNumber,
      description: { ...nullableStr, description: `At most ${PERSONA_CONTEXT_DESCRIPTION_MAX_CHARS} characters.` },
      thumbnailUrl: nullableStr,
      thumbnailTags: { ...thumbnailTagsSchema(object), nullable: true },
      spokenText: { ...nullableStr, description: `What the YouTube caption says was spoken, at most ${PERSONA_CONTEXT_SPOKEN_TEXT_MAX_CHARS} characters; null without a caption or once its text is purged.` },
      scriptMismatch: { type: 'boolean', nullable: true, description: 'True when the spoken words strayed from the script.' },
      averageViewPercentage: nullableNumber,
      viewsLift: {
        ...nullableNumber,
        description: `YouTube views in the ${PERSONA_CONTEXT_LIFT_WINDOW} window divided by the median ${PERSONA_CONTEXT_LIFT_WINDOW} YouTube views of the persona's other published posts among the last ${PERSONA_CONTEXT_LIFT_BASELINE_POSTS}; null without a ${PERSONA_CONTEXT_LIFT_WINDOW} reading or with fewer than ${PERSONA_CONTEXT_LIFT_MIN_OTHERS} other posts that have one.`,
      },
    },
    [
      'id',
      'title',
      'status',
      'slotAt',
      'publishedAt',
      'views',
      'likes',
      'comments',
      'description',
      'thumbnailUrl',
      'thumbnailTags',
      'spokenText',
      'scriptMismatch',
      'averageViewPercentage',
      'viewsLift',
    ],
  );
  const personalityMarkdown = {
    type: 'string',
    description: 'The rendered personality markdown (see GET /api/persona/personality); "# Personality" alone when none is saved.',
  };
  return {
    'GET /api/persona/context': {
      description: `Everything an agent reads before it writes for a persona: its name, personality markdown, the ${PERSONA_CONTEXT_MEMORY_LIMIT} newest memories (pinned first) and the ${PERSONA_CONTEXT_POST_LIMIT} most recent posts with summed views, likes and comments, the description, thumbnail and its tags, the spoken words, the average view percentage and the views lift.`,
      query: [{ name: 'personaId', required: true }],
      response: success({
        persona: object({ id: str, name: str }, ['id', 'name']),
        personalityMarkdown,
        personalityUpdatedAt: nullableStr,
        memories,
        recentPosts: { type: 'array', items: post },
      }),
      extraResponses: scopeDenied,
    },
    'GET /api/persona/memory': {
      description: 'Lists the shared memories of one persona, pinned first, then newest first.',
      query: [
        { name: 'personaId', required: true },
        { name: 'kind', required: false },
        { name: 'limit', required: false, description: `1 to ${PERSONA_MEMORY_LIST_MAX_LIMIT}, default 50.` },
      ],
      response: success({ memories, total: { type: 'integer' } }),
      extraResponses: scopeDenied,
    },
    'POST /api/persona/memory': {
      description: `Adds one memory to a persona. A persona keeps at most ${PERSONA_MEMORY_MAX_PER_PERSONA} memories.`,
      request: { ...object({ personaId: str, kind, content, source, pinned }, ['personaId', 'kind', 'content']), additionalProperties: false },
      response: success({ memory }),
      extraResponses: { ...scopeDenied, 409: `The persona already has ${PERSONA_MEMORY_MAX_PER_PERSONA} memories.` },
    },
    'PATCH /api/persona/memory/[id]': {
      description: 'Changes the kind, content or pinned flag of one memory. Send at least one of them.',
      request: { ...object({ kind, content, pinned }, []), additionalProperties: false },
      response: success({ memory }),
      extraResponses: scopeDenied,
    },
    'DELETE /api/persona/memory/[id]': {
      description: 'Deletes one memory.',
      response: success({ id: str }),
      extraResponses: scopeDenied,
    },
  };
}
