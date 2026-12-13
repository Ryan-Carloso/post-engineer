import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { actionDescription, movedTo, registerActionTool } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { READ_ONLY_LOCAL, DESTRUCTIVE_LOCAL_IDEMPOTENT, titled } from './tool-annotations.js';
import {
  GetToolConfigShape,
  SaveToolConfigShape,
  handleGetToolConfig,
  handleSaveToolConfig,
} from './tools-tool-config.js';

const TOOL_CONFIG_READ_SPECS = {
  get: GetToolConfigShape,
};

const TOOL_CONFIG_WRITE_SPECS = {
  save: SaveToolConfigShape,
};

export function registerToolConfigTools(server: McpServer, client: PostEngineerClient): void {
  registerActionTool(
    server,
    'tool_config',
    actionDescription(
      'Your saved research and stock tool configuration, read-only. get: which search tool (Tavily/Exa/own) and licensed stock sources (Pexels/Pixabay/Coverr) are saved for this account, each key as present + last 4 characters only — keys are never returned in full. Check it before asking the user for a key again. To save keys, use tool_config_write.',
      TOOL_CONFIG_READ_SPECS,
    ),
    TOOL_CONFIG_READ_SPECS,
    titled(READ_ONLY_LOCAL, 'Read tool settings'),
    {
      get: async () => handleGetToolConfig(client),
    },
    { movedActions: movedTo('tool_config_write', TOOL_CONFIG_WRITE_SPECS) },
  );

  registerActionTool(
    server,
    'tool_config_write',
    actionDescription(
      'Save your research and stock tool configuration. save replaces the whole saved configuration (search tool, stock sources, API keys); a key left out is forgotten, so send every key the user still has for the selected search tool and stock sources. Read what is saved with tool_config (action: get).',
      TOOL_CONFIG_WRITE_SPECS,
    ),
    TOOL_CONFIG_WRITE_SPECS,
    titled(DESTRUCTIVE_LOCAL_IDEMPOTENT, 'Save the tool settings'),
    {
      save: async (args) => handleSaveToolConfig(client, args),
    },
    { movedActions: movedTo('tool_config', TOOL_CONFIG_READ_SPECS) },
  );
}
