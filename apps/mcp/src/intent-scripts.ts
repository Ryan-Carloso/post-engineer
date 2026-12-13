import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { actionDescription, movedTo, registerActionTool } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { DESTRUCTIVE, READ_ONLY_LOCAL, titled } from './tool-annotations.js';
import {
  CreateScriptShape,
  GetScriptShape,
  ListScriptsShape,
  NextScriptShape,
  ReleaseScriptShape,
  ReviewScriptShape,
  handleCreateScript,
  handleGetScript,
  handleListScripts,
  handleNextScript,
  handleReleaseScript,
  handleReviewScript,
} from './tools-video-scripts.js';

/** scripts (action: get) takes the id; publish_video calls the same thing scriptId. */
const SCRIPT_ID_SYNONYMS = ['id', 'scriptId'] as const;

const SCRIPTS_READ_SPECS = {
  list: ListScriptsShape,
  get: GetScriptShape,
};

const SCRIPTS_WRITE_SPECS = {
  create: CreateScriptShape,
  review: ReviewScriptShape,
  next: NextScriptShape,
  release: ReleaseScriptShape,
};


export function registerScriptTools(server: McpServer, client: PostEngineerClient): void {
  registerActionTool(
    server,
    'scripts',
    actionDescription(
      'Video scripts, read-only: the scripts between a prompt and a video, with the sources of each. list: the scripts. get: one script with its sources, hook, body and scene. A writer saves a draft with scripts_write (action: create); a reviewer approves, rejects or takes a script with scripts_write (action: review or next).',
      SCRIPTS_READ_SPECS,
    ),
    SCRIPTS_READ_SPECS,
    titled(READ_ONLY_LOCAL, 'Read scripts'),
    {
      list: (args) => handleListScripts(client, args),
      get: (args) => handleGetScript(client, args),
    },
    { movedActions: movedTo('scripts_write', SCRIPTS_WRITE_SPECS), synonyms: [SCRIPT_ID_SYNONYMS] },
  );

  registerActionTool(
    server,
    'scripts_write',
    actionDescription(
      'Write and review video scripts: a prompt writes a script, the user approves it, an agent turns an approved script into a video. Writer: create saves a draft for one persona with its title, hook, body, scene (the outfit and setting) and sources; the server opens every source and refuses the script when an excerpt is not on its page, so never invent a fact or a source. Reviewer: review rejects one with a note, and approves only with an API key in yolo mode (otherwise the user approves on the site). Video maker: next takes the oldest approved script (optionally of one persona) and returns it with imagePrompt, the persona identity card plus the scene; nobody else can take it. When you publish the video made from it, pass its id as scriptId to publish_video (action: publish_existing): the post links back to the script and the script moves to used once the post publishes. If it is the wrong script or the video cannot be made, release gives it back. To read scripts, use scripts (action: list or get).',
      SCRIPTS_WRITE_SPECS,
    ),
    SCRIPTS_WRITE_SPECS,
    titled(DESTRUCTIVE, 'Write and review scripts'),
    {
      create: (args) => handleCreateScript(client, args),
      review: (args) => handleReviewScript(client, args),
      next: (args) => handleNextScript(client, args),
      release: (args) => handleReleaseScript(client, args),
    },
    { movedActions: movedTo('scripts', SCRIPTS_READ_SPECS) },
  );
}
