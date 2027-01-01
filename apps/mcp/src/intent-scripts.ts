import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { actionDescription, movedTo, registerActionTool } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { VIDEO_SCRIPT_MAX_PER_USER } from './contracts/video-scripts-limits.js';
import { DESTRUCTIVE, READ_ONLY_LOCAL, titled } from './tool-annotations.js';
import {
  CreateScriptRemoteShape,
  CreateScriptShape,
  DeleteScriptShape,
  GetScriptShape,
  ListScriptsShape,
  NextScriptShape,
  ReleaseScriptShape,
  handleCreateScript,
  handleDeleteScript,
  handleGetScript,
  handleListScripts,
  handleNextScript,
  handleReleaseScript,
} from './tools-video-scripts.js';

const SCRIPT_ID_SYNONYMS = ['id', 'scriptId'] as const;

const SCRIPTS_READ_SPECS = {
  list: ListScriptsShape,
  get: GetScriptShape,
};

const SCRIPTS_WRITE_SPECS = {
  create: CreateScriptShape,
  next: NextScriptShape,
  release: ReleaseScriptShape,
  delete: DeleteScriptShape,
};

const SCRIPTS_WRITE_REMOTE_SPECS = {
  create: CreateScriptRemoteShape,
  next: NextScriptShape,
  release: ReleaseScriptShape,
  delete: DeleteScriptShape,
};

export function registerScriptTools(server: McpServer, client: PostEngineerClient, remote: boolean): void {
  const scriptWriteSpecs = remote ? SCRIPTS_WRITE_REMOTE_SPECS : SCRIPTS_WRITE_SPECS;
  registerActionTool(
    server,
    'scripts',
    actionDescription(
      'Video scripts, read-only: the scripts between a skill and a video, with the sources of each. list: the scripts. get: one script with its sources, hook, body and scene. A writer saves a script with scripts_write (action: create); a video maker takes one with scripts_write (action: next).',
      SCRIPTS_READ_SPECS,
    ),
    SCRIPTS_READ_SPECS,
    titled(READ_ONLY_LOCAL, 'Read scripts'),
    {
      list: (args) => handleListScripts(client, args),
      get: (args) => handleGetScript(client, args),
    },
    { movedActions: movedTo('scripts_write', scriptWriteSpecs), synonyms: [SCRIPT_ID_SYNONYMS] },
  );

  registerActionTool(
    server,
    'scripts_write',
    actionDescription(
      `Write and take video scripts: a skill writes one, an agent makes the video. Writer: create saves one for a persona with its title, hook, body, scene (outfit and setting) and sources; the server opens every source and refuses an excerpt that is not on its page, so never invent a fact. Pass promptRef from the skill metadata, skillPath on local stdio, or noPrompt when no skill was followed. Video maker: next takes the oldest ready script (optionally of one persona) with imagePrompt, the persona identity card plus the scene; nobody else can take it. When you publish its video, pass the id as scriptId to publish_video (action: publish_existing): the post links back to it, and it moves to used once published. If it is wrong or cannot be made, release gives it back. delete removes a script no post uses, for good, only on the user's word; ${VIDEO_SCRIPT_MAX_PER_USER} unused ones at most. To read scripts, use scripts (action: list or get).`,
      scriptWriteSpecs,
    ),
    scriptWriteSpecs,
    titled(DESTRUCTIVE, 'Write and take scripts'),
    {
      create: (args) => handleCreateScript(client, args, remote),
      next: (args) => handleNextScript(client, args),
      release: (args) => handleReleaseScript(client, args),
      delete: (args) => handleDeleteScript(client, args),
    },
    { movedActions: movedTo('scripts', SCRIPTS_READ_SPECS) },
  );
}
