import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

export const LIVE_PROVIDERS = ['youtube', 'facebook', 'rumble'] as const;
export const LiveProviderSchema = z.enum(LIVE_PROVIDERS);
export type LiveProvider = z.infer<typeof LiveProviderSchema>;

export const LIVE_TITLE_MAX_CHARS = 100;
export const LIVE_DESCRIPTION_MAX_CHARS = 5000;

export const LiveDestinationInputSchema = z
  .object({
    provider: LiveProviderSchema,
    accountId: z.string().min(1).max(200),
  })
  .strict();
export type LiveDestinationInput = z.infer<typeof LiveDestinationInputSchema>;

export const CreateLiveBodySchema = z
  .object({
    title: z.string().trim().min(1).max(LIVE_TITLE_MAX_CHARS),
    description: z.string().max(LIVE_DESCRIPTION_MAX_CHARS).optional(),
    personaId: z.string().uuid().optional(),
    destinations: z.array(LiveDestinationInputSchema).min(1).max(3),
  })
  .strict()
  .refine(
    (body) => new Set(body.destinations.map((destination) => destination.provider)).size === body.destinations.length,
    { message: 'destinations must not repeat a provider', path: ['destinations'] },
  );
export type CreateLiveBody = z.infer<typeof CreateLiveBodySchema>;

export const LiveDestinationStatusSchema = z.enum(['pending', 'ready', 'failed', 'ended']);
export type LiveDestinationStatus = z.infer<typeof LiveDestinationStatusSchema>;

export const LiveSessionStatusSchema = z.enum(['created', 'live', 'ended', 'failed']);
export type LiveSessionStatus = z.infer<typeof LiveSessionStatusSchema>;

const LiveDestinationViewSchema = z.object({
  provider: LiveProviderSchema,
  accountId: z.string(),
  status: LiveDestinationStatusSchema,
  permalink: z.string().nullable(),
  error: z.string().nullable(),
});
export type LiveDestinationView = z.infer<typeof LiveDestinationViewSchema>;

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

export const PairingCodeResponseSchema = z.object({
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
export type ExchangePairingBody = z.infer<typeof ExchangePairingBodySchema>;

export const ExchangePairingResponseSchema = z.object({
  success: z.literal(true),
  sessionId: z.string().uuid(),
  title: z.string(),
  connections: z.array(
    z.object({
      provider: LiveProviderSchema,
      streamUrl: z.string(),
      streamKey: z.string(),
    }),
  ),
});
export type ExchangePairingResponse = z.infer<typeof ExchangePairingResponseSchema>;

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

export const SetRumbleLiveKeyResponseSchema = z.object({
  success: z.literal(true),
  accountId: z.string(),
  configured: z.literal(true),
});
export type SetRumbleLiveKeyResponse = z.infer<typeof SetRumbleLiveKeyResponseSchema>;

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
