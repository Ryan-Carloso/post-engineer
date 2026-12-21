import {
  PERSONA_CONTEXT_DESCRIPTION_MAX_CHARS,
  PERSONA_CONTEXT_LIFT_BASELINE_POSTS,
  PERSONA_CONTEXT_LIFT_MIN_OTHERS,
  PERSONA_CONTEXT_LIFT_WINDOW,
  PERSONA_CONTEXT_POST_LIMIT,
  PERSONA_CONTEXT_SPOKEN_TEXT_MAX_CHARS,
} from '../../../shared/contracts/persona-context-limits.ts';
import {
  PERSONA_SKILLS_MAX_PER_PERSONA,
  PERSONA_SKILL_MARKDOWN_MAX_BYTES,
  PERSONA_SKILL_SLUG_PATTERN,
} from '../../../shared/contracts/persona-skills-limits.ts';
import { thumbnailTagsSchema } from './openapi-thumbnail-tags-schemas.mjs';

export function personaContextOperationSchemas({ success, object, str }) {
  const nullableStr = { ...str, nullable: true };
  const nullableNumber = { type: 'number', nullable: true };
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
      'id', 'title', 'status', 'slotAt', 'publishedAt', 'views', 'likes', 'comments', 'description',
      'thumbnailUrl', 'thumbnailTags', 'spokenText', 'scriptMismatch', 'averageViewPercentage', 'viewsLift',
    ],
  );
  const markdown = { type: 'string', maxLength: PERSONA_SKILL_MARKDOWN_MAX_BYTES, description: `The full skill file, at most ${PERSONA_SKILL_MARKDOWN_MAX_BYTES} UTF-8 bytes.` };
  const skillFields = { slug: str, name: str, description: str, version: { type: 'integer', minimum: 1 }, updatedAt: str };
  const skillSummary = object(skillFields, Object.keys(skillFields));
  const skill = object({ ...skillFields, markdown }, [...Object.keys(skillFields), 'markdown']);
  const scopeDenied = { 403: 'A persona-scoped API key that does not include this persona.' };
  const slugPattern = PERSONA_SKILL_SLUG_PATTERN.source;
  const slug = { type: 'string', maxLength: 64, pattern: slugPattern, description: 'Lowercase letters, digits and hyphens, up to 64 characters.' };
  return {
    'GET /api/persona/context': {
      description: `Everything an agent reads before it writes for a persona: its name, personality markdown (with Learnings) and the ${PERSONA_CONTEXT_POST_LIMIT} most recent posts with summed views, likes and comments, the description, thumbnail and its tags, the spoken words, the average view percentage and the views lift.`,
      query: [{ name: 'personaId', required: true }],
      response: success({
        persona: object({ id: str, name: str }, ['id', 'name']),
        personalityMarkdown: { type: 'string', description: 'The personality markdown of the persona; "# Personality" alone when none is saved.' },
        personalityUpdatedAt: nullableStr,
        recentPosts: { type: 'array', items: post },
      }),
      extraResponses: scopeDenied,
    },
    'GET /api/persona/skills': {
      description: `Lists the skills of one persona (slug, name, description, version, updatedAt; no bodies). A persona keeps at most ${PERSONA_SKILLS_MAX_PER_PERSONA} skills.`,
      query: [{ name: 'personaId', required: true }],
      response: success({ skills: { type: 'array', items: skillSummary } }),
      extraResponses: scopeDenied,
    },
    'POST /api/persona/skills': {
      description: `Creates a skill file under skills/<slug>.md for one persona. markdown is "# Name", a one-line description, "---", then the body. A persona keeps at most ${PERSONA_SKILLS_MAX_PER_PERSONA} skills.`,
      request: { ...object({ personaId: str, slug, markdown }, ['personaId', 'slug', 'markdown']), additionalProperties: false },
      response: success({ skill }),
      extraResponses: {
        ...scopeDenied,
        400: 'Invalid input or skill markdown (markdown: ...).',
        409: 'The persona already has a skill with that slug, or already has the maximum number of skills.',
      },
    },
    'GET /api/persona/skills/[slug]': {
      description: 'Reads one skill of a persona, including its full markdown.',
      query: [{ name: 'personaId', required: true }],
      response: success({ skill }),
      extraResponses: { ...scopeDenied, 404: 'Persona or skill not found.' },
    },
    'PATCH /api/persona/skills/[slug]': {
      description: 'Replaces one skill file of a persona and increments its version.',
      request: { ...object({ personaId: str, markdown }, ['personaId', 'markdown']), additionalProperties: false },
      response: success({ skill }),
      extraResponses: {
        ...scopeDenied,
        400: 'Invalid input or skill markdown (markdown: ...).',
        404: 'Persona or skill not found.',
        409: 'The skill changed since it was read.',
      },
    },
  };
}
