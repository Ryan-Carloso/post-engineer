import { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import { createLive, endLive, getLive, mintLivePairingCode } from './client-live.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';
import { LIVE_PROVIDERS } from './contracts/providers.js';

const LiveDestinationShape = {
  provider: z
    .enum(LIVE_PROVIDERS)
    .describe('Network.'),
  accountId: z
    .string()
    .min(1)
    .max(200)
    .describe('Account.'),
  categoryId: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Kick category id.'),
};

export const CreateLiveShape = {
  title: z.string().trim().min(1).max(100).describe('Title.'),
  description: z
    .string()
    .max(5000)
    .optional()
    .describe('Description.'),
  personaId: z
    .string()
    .uuid()
    .optional()
    .describe('Persona.'),
  destinations: z
    .array(z.object(LiveDestinationShape).strict())
    .min(1)
    .max(4)
    .refine(
      (destinations) => new Set(destinations.map((destination) => destination.provider)).size === destinations.length,
      { message: 'destinations must not repeat a provider' },
    )
    .refine(
      (destinations) =>
        destinations.every(
          (destination) => destination.categoryId === undefined || destination.provider === 'kick',
        ),
      { message: 'categoryId is only supported for kick destinations' },
    )
    .describe('Destinations.'),
};

export const CreateLiveSchema = z.object(CreateLiveShape);

export const GetLiveShape = {
  id: z.string().uuid().describe('Session id.'),
};

export const GetLiveSchema = z.object(GetLiveShape);

export const EndLiveShape = {
  id: z.string().uuid().describe('Session id.'),
};

export const EndLiveSchema = z.object(EndLiveShape);

export const PairingCodeLiveShape = {
  id: z
    .string()
    .uuid()
    .describe('Session id.'),
};

export const PairingCodeLiveSchema = z.object(PairingCodeLiveShape);

export async function handleCreateLive(
  client: PostEngineerClient,
  args: z.infer<typeof CreateLiveSchema>,
): Promise<McpToolResponse> {
  return handleLibraryCall('live_write', 'create', () => createLive(client, args), 'Live session created');
}

export async function handleGetLive(
  client: PostEngineerClient,
  args: z.infer<typeof GetLiveSchema>,
): Promise<McpToolResponse> {
  return handleLibraryCall('live', 'get', () => getLive(client, args.id));
}

export async function handleEndLive(
  client: PostEngineerClient,
  args: z.infer<typeof EndLiveSchema>,
): Promise<McpToolResponse> {
  return handleLibraryCall('live_write', 'end', () => endLive(client, args.id), 'Live session ended');
}

export async function handlePairingCodeLive(
  client: PostEngineerClient,
  args: z.infer<typeof PairingCodeLiveSchema>,
): Promise<McpToolResponse> {
  return handleLibraryCall(
    'live_write',
    'pairing_code',
    () => mintLivePairingCode(client, args.id),
    'Pairing code minted',
  );
}
