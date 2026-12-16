import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';
import { LIVE_PROVIDERS } from './providers.js';

import type { LiveProvider } from './providers.js';

export type { LiveProvider };

const LiveProviderSchema = z.enum(LIVE_PROVIDERS);

const LIVE_TITLE_MAX_CHARS = 100;
const LIVE_DESCRIPTION_MAX_CHARS = 5000;

const LiveDestinationInputSchema = z
  .object({
    provider: LiveProviderSchema,
    accountId: z.string().min(1).max(200),
    categoryId: z.number().int().positive().optional(),
  })
  .strict()
  .refine((destination) => destination.categoryId === undefined || destination.provider === 'kick', {
    message: 'categoryId is only supported for kick destinations',
    path: ['categoryId'],
  });

export const CreateLiveBodySchema = z
  .object({
    title: z.string().trim().min(1).max(LIVE_TITLE_MAX_CHARS),
    description: z.string().max(LIVE_DESCRIPTION_MAX_CHARS).optional(),
    personaId: z.string().uuid().optional(),
    destinations: z.array(LiveDestinationInputSchema).min(1).max(4),
  })
  .strict()
  .refine(
    (body) => new Set(body.destinations.map((destination) => destination.provider)).size === body.destinations.length,
    { message: 'destinations must not repeat a provider', path: ['destinations'] },
  );
export type CreateLiveBody = z.infer<typeof CreateLiveBodySchema>;

export const LIVE_DESTINATION_STATUSES = ['pending', 'ready', 'failed', 'ended'] as const;
const LiveDestinationStatusSchema = z.enum(LIVE_DESTINATION_STATUSES);
export type LiveDestinationStatus = z.infer<typeof LiveDestinationStatusSchema>;

export const LIVE_SESSION_STATUSES = ['created', 'live', 'ended', 'failed'] as const;
const LiveSessionStatusSchema = z.enum(LIVE_SESSION_STATUSES);
export type LiveSessionStatus = z.infer<typeof LiveSessionStatusSchema>;

const LiveDestinationViewSchema = z.object({
  provider: LiveProviderSchema,
  accountId: z.string(),
  status: LiveDestinationStatusSchema,
  permalink: z.string().nullable(),
  error: z.string().nullable(),
});

const LiveSessionViewSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  description: z.string(),
  personaId: z.string().uuid().nullable(),
  status: LiveSessionStatusSchema,
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
  destinations: z.array(LiveDestinationViewSchema),
});
export type LiveSessionView = z.infer<typeof LiveSessionViewSchema>;

const LiveSessionResponseSchema = z.object({
  success: z.literal(true),
  session: LiveSessionViewSchema,
  pairingCode: z.string().optional(),
  pairingExpiresAt: z.string().optional(),
});
export type LiveSessionResponse = z.infer<typeof LiveSessionResponseSchema>;

const PairingCodeResponseSchema = z.object({
  success: z.literal(true),
  sessionId: z.string().uuid(),
  pairingCode: z.string(),
  pairingExpiresAt: z.string(),
});
export type PairingCodeResponse = z.infer<typeof PairingCodeResponseSchema>;

export const ExchangePairingBodySchema = z
  .object({
    pairingCode: z.string().min(16).max(200),
  })
  .strict();

export interface ExchangePairingResponse {
  success: true;
  sessionId: string;
  title: string;
  connections: Array<{ provider: LiveProvider; streamUrl: string; streamKey: string }>;
}

export const SetRumbleLiveKeyBodySchema = z
  .object({
    accountId: z.string().min(1).max(200),
    streamUrl: z
      .string()
      .trim()
      .max(500)
      .refine((value) => value.startsWith('rtmp://') || value.startsWith('rtmps://'), {
        message: 'streamUrl must start with rtmp:// or rtmps://',
      }),
    streamKey: z.string().trim().min(1).max(500),
  })
  .strict();
export type SetRumbleLiveKeyBody = z.infer<typeof SetRumbleLiveKeyBodySchema>;

export interface SetRumbleLiveKeyResponse {
  success: true;
  accountId: string;
  configured: true;
}

export const createLive = defineEndpoint({
  method: 'POST',
  path: '/api/live',
  body: CreateLiveBodySchema,
  response: LiveSessionResponseSchema,
});

export const getLive = defineEndpoint({
  method: 'GET',
  path: '/api/live/[id]',
  response: LiveSessionResponseSchema,
});

export const endLive = defineEndpoint({
  method: 'POST',
  path: '/api/live/[id]/end',
  response: LiveSessionResponseSchema,
});

export const mintLivePairingCode = defineEndpoint({
  method: 'POST',
  path: '/api/live/[id]/pairing',
  response: PairingCodeResponseSchema,
});
