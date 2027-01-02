import {
  VIDEO_SCRIPT_BODY_MAX,
  VIDEO_SCRIPT_HOOK_MAX,
  VIDEO_SCRIPT_LIST_LIMIT,
  VIDEO_SCRIPT_MAX_PER_USER,
  VIDEO_SCRIPT_NOTE_MAX,
  VIDEO_SCRIPT_SOURCE_EXCERPT_MAX,
  VIDEO_SCRIPT_SOURCE_EXCERPT_MIN,
  VIDEO_SCRIPT_SOURCE_TITLE_MAX,
  VIDEO_SCRIPT_SOURCE_URL_MAX,
  VIDEO_SCRIPT_SOURCES_MAX,
  VIDEO_SCRIPT_STATUSES,
  VIDEO_SCRIPT_TITLE_MAX,
} from '../../../shared/contracts/video-scripts-limits.ts';
import { scene } from './openapi-persona-card-schemas.mjs';

export function videoScriptOperationSchemas({ success, object, str }) {
  const uuid = { type: 'string', format: 'uuid' };
  const nullableTime = { type: 'string', format: 'date-time', nullable: true };
  const bounded = (max) => ({ type: 'string', minLength: 1, maxLength: max });
  const note = { ...bounded(VIDEO_SCRIPT_NOTE_MAX), description: 'Optional reason.' };
  const source = object(
    {
      url: { type: 'string', format: 'uri', minLength: 1, maxLength: VIDEO_SCRIPT_SOURCE_URL_MAX, description: 'Source URL: https only, no credentials.' },
      title: bounded(VIDEO_SCRIPT_SOURCE_TITLE_MAX),
      excerpt: { type: 'string', minLength: VIDEO_SCRIPT_SOURCE_EXCERPT_MIN, maxLength: VIDEO_SCRIPT_SOURCE_EXCERPT_MAX },
    },
    ['url', 'title', 'excerpt'],
  );
  const sources = { type: 'array', minItems: 1, maxItems: VIDEO_SCRIPT_SOURCES_MAX, items: source };
  const scriptFields = {
    id: uuid,
    personaId: uuid,
    promptVersionId: { ...uuid, nullable: true, description: 'The legacy prompt version the script was written from, if given.' },
    promptRef: { type: 'string', nullable: true, description: 'The skill prompt reference the script was written from: official:<slug>@sha256:<64hex>, local:<slug>@sha256:<64hex> or legacy:<uuid>.' },
    title: str,
    hook: str,
    body: str,
    scene,
    sources,
    sourcesVerifiedAt: { ...nullableTime },
    status: { type: 'string', enum: [...VIDEO_SCRIPT_STATUSES] },
    releaseNote: { type: 'string', nullable: true },
    createdAt: { type: 'string', format: 'date-time' },
    claimedAt: nullableTime,
  };
  const script = object(scriptFields, Object.keys(scriptFields));
  const detail = object(
    {
      ...scriptFields,
      imagePrompt: {
        type: 'string',
        nullable: true,
        description: 'The image prompt from the persona identity card copied when the script is taken plus the scene. null before then or when the persona has no card.',
      },
    },
    [...Object.keys(scriptFields), 'imagePrompt'],
  );
  const notFound = { 404: 'Unknown script (SCRIPT_NOT_FOUND).' };
  const conflict = { 409: 'The script is not in a state that allows this change (SCRIPT_STATE_CONFLICT).' };
  return {
    'GET /api/scripts': {
      description: `Lists your video scripts, newest first, at most ${VIDEO_SCRIPT_LIST_LIMIT} (truncated says when there are more). Optional query: status, personaId.`,
      query: [
        { name: 'status', required: false, enum: [...VIDEO_SCRIPT_STATUSES], description: 'Only scripts in this status.' },
        { name: 'personaId', required: false, format: 'uuid', description: 'Only scripts of this persona.' },
      ],
      response: success({ scripts: { type: 'array', items: script }, truncated: { type: 'boolean' } }),
    },
    'POST /api/scripts': {
      description: 'Saves a video script for one persona. It is ready for an agent to take right away.',
      request: {
        ...object(
          {
            personaId: uuid,
            promptVersionId: { ...uuid, description: 'Legacy prompt version the script was written from. Never with promptRef.' },
            promptRef: { type: 'string', description: 'Skill prompt reference followed: official:<slug>@sha256:<64hex> or local:<slug>@sha256:<64hex>. Never with promptVersionId.' },
            title: bounded(VIDEO_SCRIPT_TITLE_MAX),
            hook: bounded(VIDEO_SCRIPT_HOOK_MAX),
            body: bounded(VIDEO_SCRIPT_BODY_MAX),
            scene,
            sources,
          },
          ['personaId', 'title', 'hook', 'body', 'scene', 'sources'],
        ),
        additionalProperties: false,
      },
      response: success({ script }),
      extraResponses: { 201: 'Script saved.', 400: 'promptVersionId and promptRef sent together.', 404: 'Unknown persona or promptVersionId.', 409: `The account already has ${VIDEO_SCRIPT_MAX_PER_USER} scripts that no post uses (SCRIPT_LIMIT_REACHED).` },
    },
    'GET /api/scripts/[id]': {
      description: 'Reads one script with its image prompt.',
      response: success({ script: detail }),
      extraResponses: notFound,
    },
    'DELETE /api/scripts/[id]': {
      description: 'Deletes one script for good. A script in production or used by a post stays.',
      response: success({}),
      extraResponses: {
        ...notFound,
        409: 'The script is in production (SCRIPT_STATE_CONFLICT) or a post uses it (SCRIPT_IN_USE).',
      },
    },
    'POST /api/scripts/[id]/release': {
      description: 'Gives an in-production script back: it is ready again and the next agent can take it.',
      request: { ...object({ note }), additionalProperties: false },
      response: success({ script }),
      extraResponses: { ...notFound, ...conflict },
    },
    'POST /api/scripts/claim': {
      description: 'Takes the oldest ready script (optionally of one persona) and moves it to in_production. Two callers never get the same script. script is null when none is waiting.',
      request: { ...object({ personaId: uuid }), additionalProperties: false },
      response: success({ script: { ...detail, nullable: true } }),
    },
  };
}
