import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { actionDescription, movedTo, registerActionTool } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { READ_ONLY, DESTRUCTIVE, titled } from './tool-annotations.js';
import {
  CreateLiveShape,
  EndLiveShape,
  GetLiveShape,
  PairingCodeLiveShape,
  handleCreateLive,
  handleEndLive,
  handleGetLive,
  handlePairingCodeLive,
} from './tools-live.js';

const LIVE_READ_SPECS = {
  get: GetLiveShape,
};

const LIVE_WRITE_SPECS = {
  create: CreateLiveShape,
  end: EndLiveShape,
  pairing_code: PairingCodeLiveShape,
};

export function registerLiveTools(server: McpServer, client: PostEngineerClient): void {
  registerActionTool(
    server,
    'live',
    actionDescription(
      'Live session, read-only.',
      LIVE_READ_SPECS,
    ),
    LIVE_READ_SPECS,
    titled(READ_ONLY, 'Read live'),
    {
      get: async (args) => handleGetLive(client, args),
    },
    { movedActions: movedTo('live_write', LIVE_WRITE_SPECS) },
  );

  registerActionTool(
    server,
    'live_write',
    actionDescription(
      'Go live: YouTube, Facebook, Rumble. create: session id + pairing code; no keys.',
      LIVE_WRITE_SPECS,
    ),
    LIVE_WRITE_SPECS,
    titled(DESTRUCTIVE, 'Write live'),
    {
      create: async (args) => handleCreateLive(client, args),
      end: async (args) => handleEndLive(client, args),
      pairing_code: async (args) => handlePairingCodeLive(client, args),
    },
    { movedActions: movedTo('live', LIVE_READ_SPECS) },
  );
}
