import { LIVE_PROVIDERS } from '../../../shared/contracts/providers.ts';

export function liveOperationSchemas({ success, object, str }) {
  const destination = object(
    {
      provider: { type: 'string', enum: [...LIVE_PROVIDERS] },
      accountId: { type: 'string', description: 'Provider account id: YouTube channel, Facebook Page, Rumble channel, Kick user.' },
      status: { type: 'string', enum: ['pending', 'ready', 'failed', 'ended'] },
      permalink: { type: 'string', nullable: true },
      error: { type: 'string', nullable: true },
    },
    ['provider', 'accountId', 'status', 'permalink', 'error'],
  );
  const session = object(
    {
      id: { type: 'string', format: 'uuid' },
      personaId: { type: 'string', format: 'uuid', nullable: true },
      title: str,
      description: str,
      status: { type: 'string', enum: ['created', 'live', 'ended', 'failed'] },
      destinations: { type: 'array', items: destination },
      createdAt: { type: 'string', format: 'date-time' },
      startedAt: { type: 'string', format: 'date-time', nullable: true },
      endedAt: { type: 'string', format: 'date-time', nullable: true },
    },
    ['id', 'personaId', 'title', 'description', 'status', 'destinations', 'createdAt', 'startedAt', 'endedAt'],
  );
  return {
    'POST /api/live': {
      description:
        'Create a live multistream session on YouTube, Facebook, Rumble and Kick. Returns the session plus a single-use pairing code for the local runner; stream keys are never in this response. One destination failing does not block the others. One active live per user.',
      request: object(
        {
          title: { type: 'string', minLength: 1, maxLength: 100 },
          description: { type: 'string', maxLength: 5000 },
          personaId: { type: 'string', format: 'uuid' },
          destinations: {
            type: 'array',
            minItems: 1,
            maxItems: 4,
            items: object(
              {
                provider: { type: 'string', enum: [...LIVE_PROVIDERS] },
                accountId: { type: 'string', minLength: 1 },
                categoryId: { type: 'integer', minimum: 1, description: 'Kick category id; only for kick destinations.' },
              },
              ['provider', 'accountId'],
            ),
          },
        },
        ['title', 'destinations'],
      ),
      response: success({
        session,
        pairingCode: { type: 'string', description: 'Single-use code for the local runner. Omitted when every destination failed.' },
        pairingExpiresAt: { type: 'string', format: 'date-time', description: 'Omitted when every destination failed.' },
      }),
      extraResponses: {
        201: 'Session created.',
        403: 'The persona or a destination account is outside the key scope.',
        409: 'LIVE_ALREADY_ACTIVE: another live session is active.',
      },
    },
    'GET /api/live/[id]': {
      description: 'Read a live session: destination status, links and errors. Stream keys are never returned.',
      response: success({ session }),
    },
    'POST /api/live/[id]/end': {
      description: 'End the live session everywhere. YouTube and Facebook close through their APIs; Rumble and Kick end when the signal stops.',
      response: success({ session }),
      extraResponses: {
        502: 'A destination could not be ended; the session stays active so end can be retried.',
      },
    },
    'POST /api/live/[id]/pairing': {
      description: 'Mint a fresh single-use pairing code for the local runner, invalidating the previous one.',
      response: success({
        sessionId: { type: 'string', format: 'uuid' },
        pairingCode: str,
        pairingExpiresAt: { type: 'string', format: 'date-time' },
      }),
      extraResponses: {
        201: 'Pairing code minted.',
        409: 'The session has ended or has no ready destination.',
      },
    },
  };
}
