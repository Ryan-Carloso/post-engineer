import { describe, expect, it, vi } from 'vitest';
import type { PostEngineerClient } from '../client.js';
import { createLive, endLive, getLive, mintLivePairingCode } from '../client-live.js';
import { CreateLiveSchema, handleCreateLive } from '../tools-live.js';

const SESSION_ID = '22222222-2222-4222-8222-222222222222';

const SESSION = {
  success: true,
  session: {
    id: SESSION_ID,
    title: 'Live',
    description: '',
    personaId: null,
    status: 'created',
    createdAt: '2026-12-16T12:00:00.000Z',
    startedAt: null,
    endedAt: null,
    destinations: [
      {
        provider: 'youtube',
        accountId: 'channel-1',
        status: 'ready',
        permalink: 'https://www.youtube.com/watch?v=broadcast-1',
        error: null,
      },
    ],
  },
  pairingCode: 'pe-live-sample-code',
  pairingExpiresAt: '2026-12-16T12:15:00.000Z',
};

function mockClient(payload: unknown): PostEngineerClient {
  return {
    request: vi.fn(async () => payload),
    getHeaders: () => ({ Authorization: 'Bearer <redacted>' }),
  } as unknown as PostEngineerClient;
}

describe('live client', () => {
  it('creates a session and returns only the pairing code and destination status', async () => {
    const client = mockClient(SESSION);
    const result = await createLive(client, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(result.pairingCode).toBe('pe-live-sample-code');
    expect(result.session.destinations[0]?.status).toBe('ready');
    expect(client.request).toHaveBeenCalledWith(
      '/api/live',
      expect.objectContaining({ method: 'POST' }),
      'create live session',
    );
  });

  it('strips any stream key a malformed server response tries to include', async () => {
    const leaked = {
      ...SESSION,
      streamKey: 'yt-secret-key',
      session: {
        ...SESSION.session,
        destinations: [
          { ...SESSION.session.destinations[0], streamKey: 'yt-secret-key', streamUrl: 'rtmps://x/live2' },
        ],
      },
    };
    const result = await createLive(mockClient(leaked), {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(JSON.stringify(result)).not.toContain('yt-secret-key');
    expect(JSON.stringify(result)).not.toContain('rtmps://');
  });

  it('gets, ends and mints pairing codes through their routes', async () => {
    const client = mockClient(SESSION);
    await getLive(client, SESSION_ID);
    await endLive(client, SESSION_ID);
    const pairingClient = mockClient({
      success: true,
      sessionId: SESSION_ID,
      pairingCode: 'pe-live-new-code',
      pairingExpiresAt: '2026-12-16T12:15:00.000Z',
    });
    const minted = await mintLivePairingCode(pairingClient, SESSION_ID);
    expect(minted.pairingCode).toBe('pe-live-new-code');
    const paths = vi.mocked(client.request).mock.calls.map((call) => call[0]);
    expect(paths).toEqual([`/api/live/${SESSION_ID}`, `/api/live/${SESSION_ID}/end`]);
    expect(pairingClient.request).toHaveBeenCalledWith(
      `/api/live/${SESSION_ID}/pairing`,
      expect.objectContaining({ method: 'POST' }),
      'mint live pairing code',
    );
  });

  it('handler result contains no stream key', async () => {
    const client = mockClient(SESSION);
    const result = await handleCreateLive(client, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(JSON.stringify(result)).toContain('pe-live-sample-code');
    expect(JSON.stringify(result)).not.toContain('streamKey');
  });
});

describe('CreateLiveSchema', () => {
  it('rejects destinations that repeat a provider', () => {
    const parsed = CreateLiveSchema.safeParse({
      title: 'Live',
      destinations: [
        { provider: 'youtube', accountId: 'channel-1' },
        { provider: 'youtube', accountId: 'channel-2' },
      ],
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(JSON.stringify(parsed.error.issues)).toContain('destinations must not repeat a provider');
  });

  it('accepts one destination per provider', () => {
    const parsed = CreateLiveSchema.safeParse({
      title: 'Live',
      destinations: [
        { provider: 'youtube', accountId: 'channel-1' },
        { provider: 'facebook', accountId: 'page-1' },
        { provider: 'rumble', accountId: 'rumble-1' },
        { provider: 'kick', accountId: '12345', categoryId: 15 },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a categoryId on a non-kick destination', () => {
    const parsed = CreateLiveSchema.safeParse({
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1', categoryId: 15 }],
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(JSON.stringify(parsed.error.issues)).toContain('categoryId is only supported for kick');
  });
});
