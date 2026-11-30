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
  VIDEO_SCRIPT_STATUSES,
  VIDEO_SCRIPT_TITLE_MAX,
} from './contracts/video-scripts.js';
import { optionalPersonaRefShape, personaRefShape, withOptionalPersona, withPersona } from './refs.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

const SCRIPT_ID = z.string().min(1, 'id is required').describe('The script id (from scripts list, create or next).');
const NOTE = z
  .string()
  .min(1)
  .max(VIDEO_SCRIPT_NOTE_MAX)
  .optional()
  .describe(`Optional reason, at most ${VIDEO_SCRIPT_NOTE_MAX} characters.`);

export const CreateScriptShape = personaRefShape({
  title: z.string().min(1).max(VIDEO_SCRIPT_TITLE_MAX).describe(`Short name of the video, at most ${VIDEO_SCRIPT_TITLE_MAX} characters.`),
  hook: z.string().min(1).max(VIDEO_SCRIPT_HOOK_MAX).describe(`The opening line that stops the scroll, at most ${VIDEO_SCRIPT_HOOK_MAX} characters.`),
  body: z
    .string()
    .min(1)
    .max(VIDEO_SCRIPT_BODY_MAX)
    .describe(`The whole script: scenes, narration and on-screen text, at most ${VIDEO_SCRIPT_BODY_MAX} characters.`),
  scene: SceneSchema.describe(
    'How the persona appears in the video: outfit slots (top, bottom, one_piece, outerwear, footwear, accessories), style, pose, setting, lighting, framing. Same shape as persona_media render_prompt. Never describe the person (face, hair, body): that comes from the persona identity card.',
  ),
  promptVersionId: z
    .string()
    .optional()
    .describe('The versionId of the prompt you followed to write this script (prompts get returns it). Lets the user compare prompts.'),
});

export const ListScriptsShape = optionalPersonaRefShape({
  status: z.enum(VIDEO_SCRIPT_STATUSES).optional().describe('Only scripts in this status.'),
});

export const GetScriptShape = { id: SCRIPT_ID };

export const ReviewScriptShape = {
  id: SCRIPT_ID,
  decision: z.enum(['approve', 'reject']).describe('approve: the script can be produced. reject: it goes back to the writer with the note.'),
  note: NOTE,
};

export const NextScriptShape = optionalPersonaRefShape({});

export const ReleaseScriptShape = { id: SCRIPT_ID, note: NOTE };

export async function handleCreateScript(
  client: PostEngineerClient,
  args: z.infer<z.ZodObject<typeof CreateScriptShape>>,
): Promise<McpToolResponse> {
  return withPersona(client, args, ({ personaId, title, hook, body, scene, promptVersionId }) =>
    handleLibraryCall(
      () => createVideoScript(client, { personaId, title, hook, body, scene, promptVersionId }),
      'creating script',
      'Script saved as a draft. The user approves it on the site or with scripts (action: review)',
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
  'You now own this script (status in_production). Make the video from hook, body and scene; imagePrompt (when not null) is the prompt for your image tool. If it is the wrong script or you cannot make it, call scripts (action: release, id, note) so it goes back to the queue.';

export const NO_SCRIPT_WAITING =
  'No approved script is waiting. Nothing was taken. Ask the user to approve a draft (scripts list with status draft), then call next again.';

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
