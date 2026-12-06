import {
  VIDEO_SCRIPT_BODY_MAX,
  VIDEO_SCRIPT_DECISIONS,
  VIDEO_SCRIPT_HOOK_MAX,
  VIDEO_SCRIPT_LIST_LIMIT,
  VIDEO_SCRIPT_NOTE_MAX,
  VIDEO_SCRIPT_STATUSES,
  VIDEO_SCRIPT_TITLE_MAX,
} from '../../../shared/contracts/video-scripts-limits.ts';
import { scene } from './openapi-persona-card-schemas.mjs';

export function videoScriptOperationSchemas({ success, object, str }) {
  const uuid = { type: 'string', format: 'uuid' };
  const nullableTime = { type: 'string', format: 'date-time', nullable: true };
  const bounded = (max) => ({ type: 'string', minLength: 1, maxLength: max });
  const note = { ...bounded(VIDEO_SCRIPT_NOTE_MAX), description: 'Optional reason.' };
  const scriptFields = {
    id: uuid,
    personaId: uuid,
    promptVersionId: { ...uuid, nullable: true, description: 'The prompt version the script was written from, if given.' },
    title: str,
    hook: str,
    body: str,
    scene,
    status: { type: 'string', enum: [...VIDEO_SCRIPT_STATUSES] },
    reviewNote: { type: 'string', nullable: true },
    createdAt: { type: 'string', format: 'date-time' },
    reviewedAt: nullableTime,
    claimedAt: nullableTime,
  };
  const script = object(scriptFields, Object.keys(scriptFields));
  const detail = object(
    {
      ...scriptFields,
      imagePrompt: {
        type: 'string',
        nullable: true,
        description: 'The image prompt from the persona identity card copied at approval plus the scene. null before approval or when the persona has no card.',
      },
    },
    [...Object.keys(scriptFields), 'imagePrompt'],
  );
  const notFound = { 404: 'Unknown script, or a persona outside the scope of the API key (SCRIPT_NOT_FOUND).' };
  const conflict = { 409: 'The script is not in a state that allows this change (SCRIPT_STATE_CONFLICT).' };
  return {
    'GET /api/scripts': {
      description: `Lists your video scripts, newest first, at most ${VIDEO_SCRIPT_LIST_LIMIT} (truncated says when there are more). Optional query: status, personaId.`,
      response: success({ scripts: { type: 'array', items: script }, truncated: { type: 'boolean' } }),
      extraResponses: { 403: 'personaId is outside the scope of the API key.' },
    },
    'POST /api/scripts': {
      description: 'Saves a video script as a draft for one persona. The owner approves or rejects it before an agent can take it.',
      request: {
        ...object(
          {
            personaId: uuid,
            promptVersionId: { ...uuid, description: 'The versionId of the prompt the script was written from.' },
            title: bounded(VIDEO_SCRIPT_TITLE_MAX),
            hook: bounded(VIDEO_SCRIPT_HOOK_MAX),
            body: bounded(VIDEO_SCRIPT_BODY_MAX),
            scene,
          },
          ['personaId', 'title', 'hook', 'body', 'scene'],
        ),
        additionalProperties: false,
      },
      response: success({ script }),
      extraResponses: { 403: 'personaId is outside the scope of the API key.', 404: 'Unknown persona or promptVersionId.' },
    },
    'GET /api/scripts/[id]': {
      description: 'Reads one script with its image prompt.',
      response: success({ script: detail }),
      extraResponses: notFound,
    },
    'POST /api/scripts/[id]/review': {
      description: 'approve moves a draft or rejected script to approved and copies the persona identity card into it; reject moves a draft or approved script to rejected.',
      request: {
        ...object({ decision: { type: 'string', enum: [...VIDEO_SCRIPT_DECISIONS] }, note }, ['decision']),
        additionalProperties: false,
      },
      response: success({ script }),
      extraResponses: { ...notFound, ...conflict },
    },
    'POST /api/scripts/[id]/release': {
      description: 'Gives an in-production script back: it is approved again and the next agent can take it.',
      request: { ...object({ note }), additionalProperties: false },
      response: success({ script }),
      extraResponses: { ...notFound, ...conflict },
    },
    'POST /api/scripts/claim': {
      description: 'Takes the oldest approved script (optionally of one persona) and moves it to in_production. Two callers never get the same script. script is null when none is waiting.',
      request: { ...object({ personaId: uuid }), additionalProperties: false },
      response: success({ script: { ...detail, nullable: true } }),
      extraResponses: { 403: 'personaId is outside the scope of the API key.' },
    },
  };
}
