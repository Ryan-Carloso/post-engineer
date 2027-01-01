import { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import {
  claimVideoScript,
  createVideoScript,
  deleteVideoScript,
  getVideoScript,
  listVideoScripts,
  releaseVideoScript,
} from './client-video-scripts.js';
import { SceneSchema } from './contracts/persona-identity-card.js';
import {
  VIDEO_SCRIPT_BODY_MAX,
  VIDEO_SCRIPT_HOOK_MAX,
  VIDEO_SCRIPT_NOTE_MAX,
  VIDEO_SCRIPT_SOURCE_EXCERPT_MAX,
  VIDEO_SCRIPT_SOURCE_EXCERPT_MIN,
  VIDEO_SCRIPT_SOURCE_TITLE_MAX,
  VIDEO_SCRIPT_SOURCES_MAX,
  VIDEO_SCRIPT_STATUSES,
  VIDEO_SCRIPT_TITLE_MAX,
} from './contracts/video-scripts.js';
import { optionalPersonaRefShape, personaRefShape, withOptionalPersona, withPersona } from './refs.js';
import { promptDecisionFailure, resolveSkillPath } from './prompt-decision.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';
import { PromptRefSchema } from './contracts/prompt-ref.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SCRIPT_ID = z.string().min(1, 'id is required').describe('The script id: scripts (action: list) shows it, and scripts_write (action: create or next) returns it.');
const NOTE = z
  .string()
  .min(1)
  .max(VIDEO_SCRIPT_NOTE_MAX)
  .optional()
  .describe(`Optional reason, at most ${VIDEO_SCRIPT_NOTE_MAX} characters.`);

const SOURCE = z.strictObject({
  url: z.string().min(1).describe('The https URL of the page. Never a URL you did not open.'),
  title: z.string().min(1).max(VIDEO_SCRIPT_SOURCE_TITLE_MAX).describe(`Name of the page or publication, at most ${VIDEO_SCRIPT_SOURCE_TITLE_MAX} characters.`),
  excerpt: z
    .string()
    .min(VIDEO_SCRIPT_SOURCE_EXCERPT_MIN)
    .max(VIDEO_SCRIPT_SOURCE_EXCERPT_MAX)
    .describe(
      `A sentence copied word for word from the page that backs a claim in the script, ${VIDEO_SCRIPT_SOURCE_EXCERPT_MIN}-${VIDEO_SCRIPT_SOURCE_EXCERPT_MAX} characters. The server opens the page and refuses the script when the excerpt is not on it.`,
    ),
});

const SCRIPT_BASE_FIELDS = {
  title: z.string().min(1).max(VIDEO_SCRIPT_TITLE_MAX).describe(`Short name of the video, at most ${VIDEO_SCRIPT_TITLE_MAX} characters.`),
  hook: z.string().min(1).max(VIDEO_SCRIPT_HOOK_MAX).describe(`The opening line that stops the scroll, at most ${VIDEO_SCRIPT_HOOK_MAX} characters.`),
  body: z
    .string()
    .min(1)
    .max(VIDEO_SCRIPT_BODY_MAX)
    .describe(`The whole script: scenes, narration and on-screen text, at most ${VIDEO_SCRIPT_BODY_MAX} characters.`),
  scene: SceneSchema.describe(
    'How the persona appears in the video: outfit slots (top, bottom, one_piece, outerwear, footwear, accessories), style, pose, setting, lighting, framing. Same shape as persona_media (action: render_prompt). Never describe the person (face, hair, body): that comes from the persona identity card.',
  ),
  sources: z
    .array(SOURCE)
    .min(1)
    .max(VIDEO_SCRIPT_SOURCES_MAX)
    .describe(
      `1-${VIDEO_SCRIPT_SOURCES_MAX} sources the script is built on. Every fact, number or quote in the script comes from one of them; never invent one. The server checks each excerpt on its page.`,
    ),
  promptVersionId: z
    .string()
    .regex(UUID_PATTERN, 'promptVersionId must be a UUID')
    .optional()
    .describe('Legacy official prompt version UUID; prefer promptRef. Never with promptRef, skillPath or noPrompt.'),
  promptRef: PromptRefSchema.optional().describe(
    'Attribution from the skill metadata you followed: official:<slug>@sha256:<64hex> or local:<slug>@sha256:<64hex>. On local stdio use skillPath to hash a SKILL.md at use time instead.',
  ),
  noPrompt: z
    .boolean()
    .optional()
    .describe('Optional: pass true when this script was written without a skill. Omit both fields to record the same; never combine with a prompt attribution.'),
};

export const CreateScriptShape = personaRefShape({
  ...SCRIPT_BASE_FIELDS,
  skillPath: z
    .string()
    .min(1, 'skillPath is required')
    .optional()
    .describe('Local stdio only: path to the SKILL.md you followed; the server hashes the whole skill directory for promptRef. Never with promptRef or promptVersionId.'),
});

export const CreateScriptRemoteShape = personaRefShape(SCRIPT_BASE_FIELDS);

export const ListScriptsShape = optionalPersonaRefShape({
  status: z.enum(VIDEO_SCRIPT_STATUSES).optional().describe('Only scripts in this status.'),
});

export const GetScriptShape = { id: SCRIPT_ID };

export const NextScriptShape = optionalPersonaRefShape({});

export const ReleaseScriptShape = { id: SCRIPT_ID, note: NOTE };

export const DeleteScriptShape = { id: SCRIPT_ID };

export async function handleCreateScript(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof CreateScriptShape>>,
  remote = false,
): Promise<McpToolResponse> {
  const resolved = resolveSkillPath(args, remote);
  if (resolved.kind === 'error') {
    return { content: [{ type: 'text', text: `Error in scripts_write · create: ${resolved.message}` }], isError: true };
  }
  const failure = promptDecisionFailure(resolved.resolved);
  if (failure !== null) {
    return { content: [{ type: 'text', text: `Error in scripts_write · create: ${failure}` }], isError: true };
  }
  return withPersona(client, args, ({ personaId, title, hook, body, scene, sources }) =>
    handleLibraryCall(
      'scripts_write',
      'create',
      () => createVideoScript(client, {
        personaId,
        title,
        hook,
        body,
        scene,
        sources,
        promptVersionId: resolved.resolved.promptVersionId,
        promptRef: resolved.resolved.promptRef,
      }),
      'Script saved with its sources checked. It is queued for the next video (scripts_write, action: next)',
    ),
  );
}

export async function handleListScripts(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof ListScriptsShape>>,
): Promise<McpToolResponse> {
  return withOptionalPersona(client, args, ({ personaId, status }) =>
    handleLibraryCall('scripts', 'list', () => listVideoScripts(client, { personaId, status })),
  );
}

export async function handleGetScript(client: PostEngineerClient, args: { id: string }): Promise<McpToolResponse> {
  return handleLibraryCall('scripts', 'get', () => getVideoScript(client, args.id));
}

export const NEXT_SCRIPT_TAKEN =
  'You now own this script (status in_production). Make the video from hook, body and scene; imagePrompt (when not null) is the prompt for your image tool. When you publish the video, pass this script id as scriptId to publish_video (action: publish_existing) so the post links back to it. If it is the wrong script or you cannot make it, call scripts_write (action: release, id, note) so it goes back to the queue.';

export const NO_SCRIPT_WAITING =
  'No script is waiting. Nothing was taken. Save one with scripts_write (action: create), then call next again.';

export async function handleNextScript(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof NextScriptShape>>,
): Promise<McpToolResponse> {
  return withOptionalPersona(client, args, ({ personaId }) =>
    handleLibraryCall(
      'scripts_write',
      'next',
      () => claimVideoScript(client, personaId),
      (result) => (result.script === null ? NO_SCRIPT_WAITING : NEXT_SCRIPT_TAKEN),
    ),
  );
}

export async function handleReleaseScript(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof ReleaseScriptShape>>,
): Promise<McpToolResponse> {
  return handleLibraryCall(
    'scripts_write',
    'release',
    () => releaseVideoScript(client, args.id, args.note),
    'Script released: it is ready again and the next agent can take it',
  );
}

export async function handleDeleteScript(client: PostEngineerClient, args: { id: string }): Promise<McpToolResponse> {
  return handleLibraryCall('scripts_write', 'delete', () => deleteVideoScript(client, args.id), 'Script deleted for good');
}
