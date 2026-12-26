import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const service = vi.hoisted(() => ({
  create: vi.fn(),
  get: vi.fn(),
  end: vi.fn(),
  mintPairing: vi.fn(),
  exchange: vi.fn(),
  setRumbleKey: vi.fn(),
}));

vi.mock('@/lib/live-route', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/live-route')>()),
  liveService: () => service,
}));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/access', () => ({ assertAccessActive: vi.fn(async () => null) }));
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit: vi.fn(async () => null),
}));
vi.mock('@/lib/api-error-reporting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-error-reporting')>()),
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  resolveReportingUserId: vi.fn(),
}));

import { POST as createLive } from '../route';
import { GET as getLive } from '../[id]/route';
import { POST as endLive } from '../[id]/end/route';
import { POST as mintPairing } from '../[id]/pairing/route';
import { POST as exchangePairing } from '../pairing/exchange/route';
import { PUT as setRumbleKey } from '../rumble-key/route';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireSupabaseSession } from '@/lib/request-auth';
import { assertAccessActive } from '@/lib/access';

const SESSION_ID = '22222222-2222-4222-8222-222222222222';
const PERSONA_ID = '11111111-2222-4333-8444-555555555555';

const sessionValue = {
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
      { provider: 'youtube', accountId: 'channel-1', status: 'ready', permalink: null, error: null },
    ],
  },
  pairingCode: 'pe-live-test-code',
  pairingExpiresAt: '2026-12-16T12:15:00.000Z',
};

function signedIn(extra: Record<string, unknown> = {}): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: 'user-1', accessToken: 't', ...extra },
    error: null,
  } as never);
}

function post(url: string, body: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  signedIn();
  vi.mocked(applyRateLimit).mockResolvedValue(null);
  service.create.mockResolvedValue({ ok: true, value: sessionValue });
  service.get.mockResolvedValue({ ok: true, value: sessionValue });
  service.end.mockResolvedValue({ ok: true, value: sessionValue });
  service.mintPairing.mockResolvedValue({
    ok: true,
    value: { success: true, sessionId: SESSION_ID, pairingCode: 'pe-live-new', pairingExpiresAt: '2026-12-16T12:15:00.000Z' },
  });
  service.exchange.mockResolvedValue({
    ok: true,
    value: {
      success: true,
      sessionId: SESSION_ID,
      title: 'Live',
      connections: [{ provider: 'youtube', streamUrl: 'rtmps://a.rtmps.youtube.com/live2', streamKey: 'yt-key' }],
    },
  });
  service.setRumbleKey.mockResolvedValue({
    ok: true,
    value: { success: true, accountId: 'rumble-1', configured: true },
  });
});

describe('live routes', () => {
  it('forwards a kick destination categoryId to the service and rejects it elsewhere', async () => {
    const response = await createLive(
      post('https://post-engineer.test/api/live', {
        title: 'Kick live',
        destinations: [{ provider: 'kick', accountId: '12345', categoryId: 15 }],
      }),
    );
    expect(response.status).toBe(201);
    expect(service.create).toHaveBeenCalledWith(
      { userId: 'user-1' },
      { title: 'Kick live', destinations: [{ provider: 'kick', accountId: '12345', categoryId: 15 }] },
    );
    const rejected = await createLive(
      post('https://post-engineer.test/api/live', {
        title: 'Live',
        destinations: [{ provider: 'youtube', accountId: 'channel-1', categoryId: 15 }],
      }),
    );
    expect(rejected.status).toBe(400);
    expect(service.create).toHaveBeenCalledTimes(1);
  });

  it('creates a live session with its own rate-limit profile and no stream keys in the response', async () => {
    const response = await createLive(
      post('https://post-engineer.test/api/live', {
        title: 'Live',
        destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
      }),
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as Record<string, unknown>;
    expect(JSON.stringify(body)).not.toContain('yt-key');
    expect(body.pairingCode).toBe('pe-live-test-code');
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.liveCreate, 'user-1');
    expect(service.create).toHaveBeenCalledWith(
      { userId: 'user-1' },
      { title: 'Live', destinations: [{ provider: 'youtube', accountId: 'channel-1' }] },
    );
  });

  it('passes an API key caller and its requested persona to the service', async () => {
    signedIn({ isApiKey: true, keyId: 'key-1' });
    await createLive(
      post('https://post-engineer.test/api/live', {
        title: 'Live',
        personaId: PERSONA_ID,
        destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
      }),
    );
    expect(service.create.mock.calls[0]?.[0]).toEqual({ userId: 'user-1' });
    expect(service.create.mock.calls[0]?.[1]).toMatchObject({ personaId: PERSONA_ID });
  });

  it('rejects invalid bodies before the service runs', async () => {
    const duplicate = await createLive(
      post('https://post-engineer.test/api/live', {
        title: 'Live',
        destinations: [
          { provider: 'youtube', accountId: 'a' },
          { provider: 'youtube', accountId: 'b' },
        ],
      }),
    );
    expect(duplicate.status).toBe(400);
    const unknown = await createLive(
      post('https://post-engineer.test/api/live', {
        title: 'Live',
        streamKey: 'nope',
        destinations: [{ provider: 'youtube', accountId: 'a' }],
      }),
    );
    expect(unknown.status).toBe(400);
    expect(service.create).not.toHaveBeenCalled();
  });

  it('gets, ends and mints pairing codes with their own profiles', async () => {
    const context = { params: Promise.resolve({ id: SESSION_ID }) };
    const got = await getLive(new Request(`https://post-engineer.test/api/live/${SESSION_ID}`), context);
    expect(got.status).toBe(200);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.liveRead, 'user-1');
    const ended = await endLive(post(`https://post-engineer.test/api/live/${SESSION_ID}/end`, {}), context);
    expect(ended.status).toBe(200);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.liveEnd, 'user-1');
    const minted = await mintPairing(post(`https://post-engineer.test/api/live/${SESSION_ID}/pairing`, {}), context);
    expect(minted.status).toBe(201);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.livePairingMint, 'user-1');
  });

  it('answers 404 for a malformed session id without calling the service', async () => {
    const response = await getLive(new Request('https://post-engineer.test/api/live/nope'), {
      params: Promise.resolve({ id: 'nope' }),
    });
    expect(response.status).toBe(404);
    expect(service.get).not.toHaveBeenCalled();
  });

  it('exchanges a pairing code without a session, rate limited by caller', async () => {
    const response = await exchangePairing(
      post('https://post-engineer.test/api/live/pairing/exchange', { pairingCode: 'pe-live-test-code-123456' }),
    );
    expect(response.status).toBe(200);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.livePairingExchange);
    expect(service.exchange).toHaveBeenCalledWith('pe-live-test-code-123456');
  });

  it('saves the rumble key for a browser session and refuses API keys', async () => {
    const body = { accountId: 'rumble-1', streamUrl: 'rtmp://live.rumble.com/live', streamKey: 'rumble-secret' };
    const saved = await setRumbleKey(
      new Request('https://post-engineer.test/api/live/rumble-key', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    expect(saved.status).toBe(200);
    expect(JSON.stringify(await saved.json())).not.toContain('rumble-secret');
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.liveRumbleKey, 'user-1');
    signedIn({ isApiKey: true, keyId: 'key-1' });
    const refused = await setRumbleKey(
      new Request('https://post-engineer.test/api/live/rumble-key', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'BROWSER_SESSION_REQUIRED' });
    expect(service.setRumbleKey).toHaveBeenCalledTimes(1);
  });

  it('returns the rate-limit response', async () => {
    vi.mocked(applyRateLimit).mockResolvedValueOnce(NextResponse.json({ success: false }, { status: 429 }));
    const response = await createLive(
      post('https://post-engineer.test/api/live', {
        title: 'Live',
        destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
      }),
    );
    expect(response.status).toBe(429);
    expect(service.create).not.toHaveBeenCalled();
  });
});

describe('live route guards', () => {
  const context = { params: Promise.resolve({ id: SESSION_ID }) };
  const createBody = { title: 'Live', destinations: [{ provider: 'youtube', accountId: 'channel-1' }] };
  const rumbleBody = { accountId: 'rumble-1', streamUrl: 'rtmp://live.rumble.com/live', streamKey: 'rumble-secret' };

  function putRumble(): Request {
    return new Request('https://post-engineer.test/api/live/rumble-key', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rumbleBody),
    });
  }

  it('answers 401 on every signed-in route without a session', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    } as never);
    const responses = [
      await createLive(post('https://post-engineer.test/api/live', createBody)),
      await getLive(new Request(`https://post-engineer.test/api/live/${SESSION_ID}`), context),
      await endLive(post(`https://post-engineer.test/api/live/${SESSION_ID}/end`, {}), context),
      await mintPairing(post(`https://post-engineer.test/api/live/${SESSION_ID}/pairing`, {}), context),
      await setRumbleKey(putRumble()),
    ];
    expect(responses.map((response) => response.status)).toEqual([401, 401, 401, 401, 401]);
    expect(service.create).not.toHaveBeenCalled();
    expect(service.get).not.toHaveBeenCalled();
    expect(service.end).not.toHaveBeenCalled();
    expect(service.mintPairing).not.toHaveBeenCalled();
    expect(service.setRumbleKey).not.toHaveBeenCalled();
  });

  it('returns the rate-limit response on every route', async () => {
    vi.mocked(applyRateLimit).mockResolvedValue(NextResponse.json({ success: false }, { status: 429 }));
    const responses = [
      await getLive(new Request(`https://post-engineer.test/api/live/${SESSION_ID}`), context),
      await endLive(post(`https://post-engineer.test/api/live/${SESSION_ID}/end`, {}), context),
      await mintPairing(post(`https://post-engineer.test/api/live/${SESSION_ID}/pairing`, {}), context),
      await exchangePairing(post('https://post-engineer.test/api/live/pairing/exchange', { pairingCode: 'pe-live-test-code-123456' })),
      await setRumbleKey(putRumble()),
    ];
    expect(responses.map((response) => response.status)).toEqual([429, 429, 429, 429, 429]);
    expect(service.get).not.toHaveBeenCalled();
    expect(service.exchange).not.toHaveBeenCalled();
    expect(service.setRumbleKey).not.toHaveBeenCalled();
  });

  it('refuses creation when account access is blocked', async () => {
    vi.mocked(assertAccessActive).mockResolvedValueOnce(
      NextResponse.json({ success: false }, { status: 403 }) as never,
    );
    const response = await createLive(post('https://post-engineer.test/api/live', createBody));
    expect(response.status).toBe(403);
    expect(assertAccessActive).toHaveBeenCalledWith('user-1', { route: 'POST /api/live' });
    expect(service.create).not.toHaveBeenCalled();
  });

  it('answers 404 for malformed ids on end and pairing mint', async () => {
    const bad = { params: Promise.resolve({ id: 'nope' }) };
    expect((await endLive(post('https://post-engineer.test/api/live/nope/end', {}), bad)).status).toBe(404);
    expect((await mintPairing(post('https://post-engineer.test/api/live/nope/pairing', {}), bad)).status).toBe(404);
    expect(service.end).not.toHaveBeenCalled();
    expect(service.mintPairing).not.toHaveBeenCalled();
  });

  it('rejects invalid exchange and rumble-key bodies before the service runs', async () => {
    const exchange = await exchangePairing(post('https://post-engineer.test/api/live/pairing/exchange', {}));
    expect(exchange.status).toBe(400);
    const rumble = await setRumbleKey(
      new Request('https://post-engineer.test/api/live/rumble-key', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: 'rumble-1' }),
      }),
    );
    expect(rumble.status).toBe(400);
    expect(service.exchange).not.toHaveBeenCalled();
    expect(service.setRumbleKey).not.toHaveBeenCalled();
  });

  it('refuses the rumble key save for OAuth callers, naming OAuth in the message', async () => {
    signedIn({ isOAuth: true });
    const response = await setRumbleKey(putRumble());
    expect(response.status).toBe(403);
    expect(JSON.stringify(await response.json())).toContain('not through an OAuth app');
    expect(service.setRumbleKey).not.toHaveBeenCalled();
  });

  it('passes service failures through with their status and code', async () => {
    service.get.mockResolvedValue({
      ok: false,
      status: 404,
      message: 'Live session not found.',
      code: 'LIVE_SESSION_NOT_FOUND',
    });
    const response = await getLive(new Request(`https://post-engineer.test/api/live/${SESSION_ID}`), context);
    expect(response.status).toBe(404);
    expect(JSON.stringify(await response.json())).toContain('LIVE_SESSION_NOT_FOUND');
  });
});
