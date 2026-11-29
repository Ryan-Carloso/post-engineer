import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { actionDescription, actionShape, byAction } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { DESTRUCTIVE } from './tool-annotations.js';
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

const SCRIPTS_SPECS = {
  create: CreateScriptShape,
  list: ListScriptsShape,
  get: GetScriptShape,
  review: ReviewScriptShape,
  next: NextScriptShape,
  release: ReleaseScriptShape,
};

const SCRIPTS_DESCRIPTION =
  'Video scripts: a prompt writes a script, the user approves it, an agent turns an approved script into a video. Writer: create saves a draft for one persona with its title, hook, body and scene (the outfit and setting). Reviewer: list and get show scripts; review approves or rejects one with a note. Video maker: next takes the oldest approved script (optionally of one persona) and returns it with imagePrompt, the persona identity card plus the scene; nobody else can take it. If it is the wrong script or the video cannot be made, release gives it back.';

export function registerScriptTools(server: McpServer, client: PostEngineerClient): void {
  server.tool(
    'scripts',
    actionDescription(SCRIPTS_DESCRIPTION, SCRIPTS_SPECS),
    actionShape(SCRIPTS_SPECS),
    DESTRUCTIVE,
    byAction(
      {
        create: (args) => handleCreateScript(client, args),
        list: (args) => handleListScripts(client, args),
        get: (args) => handleGetScript(client, args),
        review: (args) => handleReviewScript(client, args),
        next: (args) => handleNextScript(client, args),
        release: (args) => handleReleaseScript(client, args),
      },
      SCRIPTS_SPECS,
      'scripts',
    ),
  );
}
