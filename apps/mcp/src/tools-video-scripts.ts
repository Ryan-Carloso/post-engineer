import { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import {
  claimVideoScript,
  createVideoScript,
  getVideoScript,
  listVideoScripts,
  releaseVideoScript,
  reviewVideoScript,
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
import { promptDecisionFailure } from './prompt-decision.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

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

export const CreateScriptShape = personaRefShape({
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
      `1-${VIDEO_SCRIPT_SOURCES_MAX} sources the script is built on. Every fact, number or quote in the script comes from one of them; never invent one. The user checks them before approving.`,
    ),
  promptVersionId: z
    .string()
    .regex(UUID_PATTERN, 'promptVersionId must be a UUID')
    .optional()
    .describe('The versionId of the prompt you followed to write this script (prompts (action: get) returns it). Lets the user compare prompts. Pass exactly one of promptVersionId or noPrompt.'),
  noPrompt: z
    .boolean()
    .optional()
    .describe('Pass true instead of promptVersionId when this script was written without a prompt. Exactly one of promptVersionId or noPrompt: true is required.'),
});

export const ListScriptsShape = optionalPersonaRefShape({
  status: z.enum(VIDEO_SCRIPT_STATUSES).optional().describe('Only scripts in this status.'),
});

export const GetScriptShape = { id: SCRIPT_ID };

export const ReviewScriptShape = {
  id: SCRIPT_ID,
  decision: z
    .enum(['approve', 'reject'])
    .describe(
      'approve: the script can be produced (only an API key in yolo mode may approve; otherwise the user approves on the site). reject: it goes back to the writer with the note.',
    ),
  note: NOTE,
};

export const NextScriptShape = optionalPersonaRefShape({});

export const ReleaseScriptShape = { id: SCRIPT_ID, note: NOTE };

export async function handleCreateScript(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof CreateScriptShape>>,
): Promise<McpToolResponse> {
  const failure = await promptDecisionFailure(client, args);
  if (failure !== null) {
    return { content: [{ type: 'text', text: `Error creating script: ${failure}` }], isError: true };
  }
  return withPersona(client, args, ({ personaId, title, hook, body, scene, sources, promptVersionId }) =>
    handleLibraryCall(
      () => createVideoScript(client, { personaId, title, hook, body, scene, sources, promptVersionId }),
      'creating script',
      'Script saved as a draft with its sources checked. The user reviews it and approves it on the site (Posts > Scripts)',
    ),
  );
}

export async function handleListScripts(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof ListScriptsShape>>,
): Promise<McpToolResponse> {
  return withOptionalPersona(client, args, ({ personaId, status }) =>
    handleLibraryCall(() => listVideoScripts(client, { personaId, status }), 'listing scripts'),
  );
}

export async function handleGetScript(client: PostEngineerClient, args: { id: string }): Promise<McpToolResponse> {
  return handleLibraryCall(() => getVideoScript(client, args.id), 'getting script');
}

export async function handleReviewScript(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof ReviewScriptShape>>,
): Promise<McpToolResponse> {
  return handleLibraryCall(
    () => reviewVideoScript(client, args.id, { decision: args.decision, note: args.note }),
    'reviewing script',
  );
}

export const NEXT_SCRIPT_TAKEN =
  'You now own this script (status in_production). Make the video from hook, body and scene; imagePrompt (when not null) is the prompt for your image tool. When you publish the video, pass this script id as scriptId to publish_video (action: publish_existing) so the post links back to it. If it is the wrong script or you cannot make it, call scripts (action: release, id, note) so it goes back to the queue.';

export const NO_SCRIPT_WAITING =
  'No approved script is waiting. Nothing was taken. Ask the user to approve a draft (scripts (action: list) with status draft), then call next again.';

export async function handleNextScript(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof NextScriptShape>>,
): Promise<McpToolResponse> {
  return withOptionalPersona(client, args, ({ personaId }) =>
    handleLibraryCall(
      () => claimVideoScript(client, personaId),
      'taking the next script',
      (result) => (result.script === null ? NO_SCRIPT_WAITING : NEXT_SCRIPT_TAKEN),
    ),
  );
}

export async function handleReleaseScript(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof ReleaseScriptShape>>,
): Promise<McpToolResponse> {
  return handleLibraryCall(
    () => releaseVideoScript(client, args.id, args.note),
    'releasing script',
    'Script released: it is approved again and the next agent can take it',
  );
}
