import { describe, expect, it, vi } from 'vitest';
import { LiveService, type LiveCaller, type LiveServiceDeps } from '@/lib/live-service';
import type {
  LiveDestinationRow,
  LiveSessionRow,
  LiveStore,
} from '@/lib/live-store';
import type { LiveConnection } from '@/lib/live-providers';

const USER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const PERSONA = '11111111-2222-4333-8444-555555555555';
const NOW = new Date('2026-12-16T12:00:00.000Z');

class FakeStore implements LiveStore {
  sessions: LiveSessionRow[] = [];
  destinations: LiveDestinationRow[] = [];
  accounts = new Set<string>(['youtube:channel-1', 'facebook:page-1', 'kick:12345']);
  personas = new Set<string>([PERSONA]);
  private sequence = 0;

  async findActiveSession(userId: string): Promise<LiveSessionRow | null> {
    return (
      this.sessions.find(
        (session) => session.user_id === userId && (session.status === 'created' || session.status === 'live'),
      ) ?? null
    );
  }

  async insertSession(row: {
    user_id: string;
    persona_id: string | null;
    title: string;
    description: string;
    status: LiveSessionRow['status'];
  }): Promise<LiveSessionRow> {
    this.sequence += 1;
    const session: LiveSessionRow = {
      id: `22222222-2222-4222-8222-${String(this.sequence).padStart(12, '0')}`,
      pairing_code_hash: null,
      pairing_expires_at: null,
      pairing_used_at: null,
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
      started_at: null,
      ended_at: null,
      ...row,
    };
    this.sessions.push(session);
    return session;
  }

  async insertDestinations(
    rows: Array<{
      session_id: string;
      user_id: string;
      provider: LiveDestinationRow['provider'];
      provider_account_id: string;
      status: LiveDestinationRow['status'];
    }>,
  ): Promise<LiveDestinationRow[]> {
    const inserted = rows.map((row, index) => {
      const destination: LiveDestinationRow = {
        id: `dest-${row.session_id}-${index}`,
        external_id: null,
        external_stream_id: null,
        encrypted_connection: null,
        permalink: null,
        error: null,
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
        ended_at: null,
        ...row,
      };
      this.destinations.push(destination);
      return destination;
    });
    return inserted;
  }

  async updateSession(id: string, userId: string, patch: Partial<LiveSessionRow>): Promise<void> {
    const session = this.sessions.find((row) => row.id === id && row.user_id === userId);
    if (session) Object.assign(session, patch);
  }

  async updateDestination(id: string, userId: string, patch: Partial<LiveDestinationRow>): Promise<void> {
    const destination = this.destinations.find((row) => row.id === id && row.user_id === userId);
    if (destination) Object.assign(destination, patch);
  }

  async getSession(userId: string, id: string) {
    const session = this.sessions.find((row) => row.id === id && row.user_id === userId);
    if (!session) return null;
    return {
      session,
      destinations: this.destinations.filter((row) => row.session_id === id),
    };
  }

  async getSessionByPairingHash(hash: string) {
    const session = this.sessions.find((row) => row.pairing_code_hash === hash);
    if (!session) return null;
    return {
      session,
      destinations: this.destinations.filter((row) => row.session_id === session.id),
    };
  }

  async claimPairing(id: string, hash: string, nowIso: string): Promise<boolean> {
    const session = this.sessions.find((row) => row.id === id);
    if (!session) return false;
    if (session.pairing_code_hash !== hash) return false;
    if (session.pairing_used_at !== null) return false;
    if (session.pairing_expires_at === null || session.pairing_expires_at <= nowIso) return false;
    session.pairing_used_at = nowIso;
    return true;
  }

  async accountExists(_userId: string, provider: string, accountId: string): Promise<boolean> {
    return this.accounts.has(`${provider}:${accountId}`);
  }

  async openDestinationsOfAccount(userId: string, provider: string, accountId: string): Promise<LiveDestinationRow[]> {
    return this.destinations.filter(
      (row) =>
        row.user_id === userId &&
        row.provider === provider &&
        row.provider_account_id === accountId &&
        (row.status === 'ready' || row.status === 'pending'),
    );
  }

  async personaExists(_userId: string, personaId: string): Promise<boolean> {
    return this.personas.has(personaId);
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function providerFetch(failFacebook = false) {
  return vi.fn(async (url: string, init: RequestInit) => {
    if (new URL(url).hostname === 'youtube.googleapis.com') {
      if (url.includes('/liveBroadcasts?') && init.method === 'POST') return jsonResponse({ id: 'broadcast-1' });
      if (url.includes('/liveStreams?')) {
        return jsonResponse({
          id: 'stream-1',
          cdn: { ingestionInfo: { rtmpsIngestionAddress: 'rtmps://a.rtmps.youtube.com/live2', streamName: 'yt-key' } },
        });
      }
      return jsonResponse({ id: 'broadcast-1' });
    }
    if (url.includes('/live_videos')) {
      if (failFacebook) {
        return jsonResponse({ error: { message: 'Page needs 100 followers rtmps://x/rtmp/fb-key' } }, 400);
      }
      return jsonResponse({
        id: 'fb-live-1',
        secure_stream_url: 'rtmps://live-api-s.facebook.com:443/rtmp/fb-key',
        permalink_url: '/page/videos/fb-live-1',
      });
    }
    if (new URL(url).hostname === 'api.kick.com') {
      if (init.method === 'PATCH') return new Response(null, { status: 204 });
      return jsonResponse({
        data: [
          {
            broadcaster_user_id: 12345,
            slug: 'streamer',
            stream_title: 'Old',
            category: { id: 15, name: 'Just Chatting', thumbnail: '' },
            stream: { url: 'rtmps://ingest.kick.example/app', key: 'kick-key', is_live: false, viewer_count: 0 },
          },
        ],
      });
    }
    return jsonResponse({ success: true });
  });
}

const directYouTubeCall: LiveServiceDeps['callYouTube'] = (_request, run) => run();

function makeService(
  store: FakeStore,
  fetchFn = providerFetch(),
  callYouTube = directYouTubeCall,
  accessActive: LiveServiceDeps['accessActive'] = async () => true,
) {
  return new LiveService({
    store,
    accessToken: async () => 'provider-token',
    accessActive,
    callYouTube,
    fetchFn: fetchFn as never,
    now: () => NOW,
    encryptConnection: (connection: LiveConnection) => `enc:${JSON.stringify(connection)}`,
    decryptConnection: (encrypted: string) => JSON.parse(encrypted.replace('enc:', '')) as LiveConnection,
  });
}

const caller: LiveCaller = { userId: USER };

const allDestinations = [
  { provider: 'youtube' as const, accountId: 'channel-1' },
  { provider: 'facebook' as const, accountId: 'page-1' },
];

describe('LiveService.create', () => {
  it('creates both destinations, returns only a pairing code, and stores connections encrypted', async () => {
    const store = new FakeStore();
    const service = makeService(store);
    const outcome = await service.create(caller, { title: 'Live', destinations: allDestinations });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.pairingCode).toMatch(/^pe-live-/);
    expect(outcome.value.session.destinations.map((destination) => destination.status)).toEqual([
      'ready',
      'ready',
    ]);
    const serialized = JSON.stringify(outcome.value);
    for (const secret of ['yt-key', 'fb-key', 'rtmp://', 'rtmps://', 'provider-token']) {
      expect(serialized).not.toContain(secret);
    }
    for (const destination of store.destinations) {
      expect(destination.encrypted_connection).toMatch(/^enc:/);
    }
    expect(store.sessions[0]?.pairing_code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(store.sessions[0]?.pairing_code_hash).not.toBe(outcome.value.pairingCode);
  });

  it('keeps other destinations ready when one provider fails, with a scrubbed actionable error', async () => {
    const store = new FakeStore();
    const service = makeService(store, providerFetch(true));
    const outcome = await service.create(caller, { title: 'Live', destinations: allDestinations });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const byProvider = new Map(outcome.value.session.destinations.map((destination) => [destination.provider, destination]));
    expect(byProvider.get('youtube')?.status).toBe('ready');
    expect(byProvider.get('facebook')?.status).toBe('failed');
    expect(byProvider.get('facebook')?.error).toContain('100 followers');
    expect(byProvider.get('facebook')?.error).not.toContain('fb-key');
    expect(outcome.value.pairingCode).toBeDefined();
  });

  it('marks the session failed with no pairing code when every destination fails', async () => {
    const store = new FakeStore();
    const service = makeService(store, providerFetch(true));
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [{ provider: 'facebook', accountId: 'page-1' }],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.session.status).toBe('failed');
    expect(outcome.value.pairingCode).toBeUndefined();
    const again = await service.create(caller, {
      title: 'Live again',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(again.ok).toBe(true);
  });

  it('creates a kick destination, pushes title and category, and never returns the key', async () => {
    const store = new FakeStore();
    const fetchFn = providerFetch();
    const service = makeService(store, fetchFn);
    const outcome = await service.create(caller, {
      title: 'Kick live',
      destinations: [{ provider: 'kick', accountId: '12345', categoryId: 15 }],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.session.destinations).toEqual([
      {
        provider: 'kick',
        accountId: '12345',
        status: 'ready',
        permalink: 'https://kick.com/streamer',
        error: null,
      },
    ]);
    expect(JSON.stringify(outcome.value)).not.toContain('kick-key');
    const patch = fetchFn.mock.calls.find(([, init]) => (init as RequestInit).method === 'PATCH');
    expect(JSON.parse(String((patch?.[1] as RequestInit).body))).toEqual({
      stream_title: 'Kick live',
      category_id: 15,
    });
    const exchange = await service.exchange(outcome.value.pairingCode ?? '');
    expect(exchange.ok).toBe(true);
    if (!exchange.ok) return;
    expect(exchange.value.connections).toEqual([
      { provider: 'kick', streamUrl: 'rtmps://ingest.kick.example/app', streamKey: 'kick-key' },
    ]);
    const callsBeforeEnd = fetchFn.mock.calls.length;
    const ended = await service.end(caller, outcome.value.session.id);
    expect(ended.ok).toBe(true);
    if (!ended.ok) return;
    expect(ended.value.session.status).toBe('ended');
    expect(fetchFn.mock.calls).toHaveLength(callsBeforeEnd);
  });

  it('keeps youtube ready when kick has no stream key scope', async () => {
    const store = new FakeStore();
    const base = providerFetch();
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      if (new URL(url).hostname === 'api.kick.com') {
        return jsonResponse({
          data: [
            {
              broadcaster_user_id: 12345,
              slug: 'streamer',
              stream_title: '',
              category: { id: 0, name: '', thumbnail: '' },
              stream: { url: 'rtmps://ingest.kick.example/app', is_live: false, viewer_count: 0 },
            },
          ],
        });
      }
      return base(url, init);
    });
    const service = makeService(store, fetchFn as never);
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [
        { provider: 'youtube', accountId: 'channel-1' },
        { provider: 'kick', accountId: '12345' },
      ],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const byProvider = new Map(
      outcome.value.session.destinations.map((destination) => [destination.provider, destination]),
    );
    expect(byProvider.get('youtube')?.status).toBe('ready');
    expect(byProvider.get('kick')?.status).toBe('failed');
    expect(byProvider.get('kick')?.error).toContain('stream key read permission');
    expect(outcome.value.pairingCode).toBeDefined();
  });

  it('rejects a second active live for the same user', async () => {
    const store = new FakeStore();
    const service = makeService(store);
    await service.create(caller, { title: 'Live', destinations: [{ provider: 'youtube', accountId: 'channel-1' }] });
    const second = await service.create(caller, {
      title: 'Live two',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(second).toEqual({
      ok: false,
      status: 409,
      message: 'A live session is already active. End it before creating another.',
      code: 'LIVE_ALREADY_ACTIVE',
    });
  });

  it('creates with or without a persona, bound account or not, for every caller type', async () => {
    const withPersona = await makeService(new FakeStore()).create(caller, {
      title: 'Live',
      personaId: PERSONA,
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(withPersona.ok).toBe(true);
    const withoutPersona = await makeService(new FakeStore()).create(caller, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(withoutPersona.ok).toBe(true);
  });
});

describe('LiveService pairing exchange and end', () => {
  async function createdLive() {
    const store = new FakeStore();
    const fetchFn = providerFetch();
    const service = makeService(store, fetchFn);
    const outcome = await service.create(caller, { title: 'Live', destinations: allDestinations });
    if (!outcome.ok || outcome.value.pairingCode === undefined) throw new Error('create failed');
    return { store, service, fetchFn, sessionId: outcome.value.session.id, pairingCode: outcome.value.pairingCode };
  }

  it('exchanges a pairing code once for the connections and marks the session live', async () => {
    const { store, service, sessionId, pairingCode } = await createdLive();
    const exchanged = await service.exchange(pairingCode);
    expect(exchanged.ok).toBe(true);
    if (!exchanged.ok) return;
    expect(exchanged.value.connections).toEqual([
      { provider: 'youtube', streamUrl: 'rtmps://a.rtmps.youtube.com/live2', streamKey: 'yt-key' },
      { provider: 'facebook', streamUrl: 'rtmps://live-api-s.facebook.com:443/rtmp', streamKey: 'fb-key' },
    ]);
    expect(store.sessions[0]?.status).toBe('live');
    expect(store.sessions[0]?.started_at).toBe(NOW.toISOString());
    const replay = await service.exchange(pairingCode);
    expect(replay).toEqual({ ok: false, status: 401, message: 'Pairing code is invalid or expired.', code: 'LIVE_PAIRING_INVALID' });
    const minted = await service.mintPairing(caller, sessionId);
    expect(minted.ok).toBe(true);
    if (!minted.ok) return;
    const second = await service.exchange(minted.value.pairingCode);
    expect(second.ok).toBe(true);
  });

  it('rejects an expired pairing code', async () => {
    const { store, service, pairingCode } = await createdLive();
    const session = store.sessions[0];
    if (session) session.pairing_expires_at = new Date(NOW.getTime() - 1000).toISOString();
    expect(await service.exchange(pairingCode)).toMatchObject({ ok: false, status: 401 });
  });

  it('ends youtube and facebook via API, wipes stored connections, and is idempotent', async () => {
    const { store, service, fetchFn, sessionId } = await createdLive();
    const ended = await service.end(caller, sessionId);
    expect(ended.ok).toBe(true);
    if (!ended.ok) return;
    expect(ended.value.session.status).toBe('ended');
    expect(ended.value.session.destinations.every((destination) => destination.status === 'ended')).toBe(true);
    expect(JSON.stringify(ended.value)).not.toContain('yt-key');
    for (const destination of store.destinations) {
      expect(destination.encrypted_connection).toBeNull();
    }
    expect(store.sessions[0]?.pairing_code_hash).toBeNull();
    const urls = fetchFn.mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes('broadcastStatus=complete'))).toBe(true);
    const again = await service.end(caller, sessionId);
    expect(again.ok).toBe(true);
  });

  it('hides sessions from another user', async () => {
    const { service, sessionId } = await createdLive();
    const other: LiveCaller = { userId: 'user-2' };
    expect(await service.get(other, sessionId)).toMatchObject({ ok: false, status: 404 });
    expect(await service.end(other, sessionId)).toMatchObject({ ok: false, status: 404 });
  });
});

describe('LiveService.create failures', () => {
  it('rejects an unknown persona before inserting anything', async () => {
    const store = new FakeStore();
    const service = makeService(store);
    const outcome = await service.create(caller, {
      title: 'Live',
      personaId: '99999999-8888-4777-8666-555555555555',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(outcome).toEqual({ ok: false, status: 404, message: 'Persona not found.', code: 'PERSONA_NOT_FOUND' });
    expect(store.sessions).toHaveLength(0);
  });

  it('rejects a persona that no longer exists', async () => {
    const store = new FakeStore();
    store.personas.delete(PERSONA);
    const service = makeService(store);
    const outcome = await service.create(caller, {
      title: 'Live',
      personaId: PERSONA,
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(outcome).toMatchObject({ ok: false, status: 404, message: 'Persona not found.' });
    expect(store.sessions).toHaveLength(0);
  });

  it('keeps the description and persona on the created session', async () => {
    const store = new FakeStore();
    const service = makeService(store);
    const outcome = await service.create(caller, {
      title: 'Live',
      description: 'Weekly show',
      personaId: PERSONA,
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.session.description).toBe('Weekly show');
    expect(outcome.value.session.personaId).toBe(PERSONA);
  });

  it('maps the one-active-session unique index race to a conflict', async () => {
    const store = new FakeStore();
    store.insertSession = async () => {
      throw new Error('duplicate key value violates unique constraint "live_sessions_one_active_per_user_idx"');
    };
    const service = makeService(store);
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(outcome).toEqual({
      ok: false,
      status: 409,
      message: 'A live session is already active. End it before creating another.',
      code: 'LIVE_ALREADY_ACTIVE',
    });
  });

  it('rethrows unexpected insert failures instead of masking them', async () => {
    const store = new FakeStore();
    store.insertSession = async () => {
      throw new Error('connection reset');
    };
    const service = makeService(store);
    await expect(
      service.create(caller, { title: 'Live', destinations: [{ provider: 'youtube', accountId: 'channel-1' }] }),
    ).rejects.toThrow('connection reset');
  });

  it('fails the destination with a connect message when the account is not connected', async () => {
    const store = new FakeStore();
    const service = makeService(store);
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'unknown-channel' }],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.session.status).toBe('failed');
    expect(outcome.value.session.destinations[0]?.error).toContain('YouTube account is not connected');
  });

  it('answers 500 when the created session cannot be reloaded', async () => {
    const readyStore = new FakeStore();
    readyStore.getSession = async () => null;
    const ready = await makeService(readyStore).create(caller, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(ready).toEqual({
      ok: false,
      status: 500,
      message: 'Failed to load the live session.',
      code: 'INTERNAL_ERROR',
    });
    const failedStore = new FakeStore();
    failedStore.getSession = async () => null;
    const failed = await makeService(failedStore, providerFetch(true)).create(caller, {
      title: 'Live',
      destinations: [{ provider: 'facebook', accountId: 'page-1' }],
    });
    expect(failed).toMatchObject({ ok: false, status: 500, code: 'INTERNAL_ERROR' });
  });
});

describe('LiveService get, mint and exchange failures', () => {
  async function createdYouTubeLive() {
    const store = new FakeStore();
    const service = makeService(store);
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    if (!outcome.ok || outcome.value.pairingCode === undefined) throw new Error('create failed');
    return { store, service, sessionId: outcome.value.session.id, pairingCode: outcome.value.pairingCode };
  }

  it('gets a session and answers 404 for an unknown one', async () => {
    const { service, sessionId } = await createdYouTubeLive();
    const got = await service.get(caller, sessionId);
    expect(got.ok).toBe(true);
    if (!got.ok) return;
    expect(got.value.session.id).toBe(sessionId);
    expect(await service.get(caller, '99999999-8888-4777-8666-555555555555')).toEqual({
      ok: false,
      status: 404,
      message: 'Live session not found.',
      code: 'LIVE_SESSION_NOT_FOUND',
    });
  });

  it('refuses to mint for unknown, ended, unready or another user sessions', async () => {
    const { store, service, sessionId } = await createdYouTubeLive();
    expect(await service.mintPairing(caller, '99999999-8888-4777-8666-555555555555')).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(await service.mintPairing({ userId: 'user-2' }, sessionId)).toMatchObject({ ok: false, status: 404 });
    const destination = store.destinations[0];
    if (destination) destination.status = 'failed';
    expect(await service.mintPairing(caller, sessionId)).toEqual({
      ok: false,
      status: 409,
      message: 'No destination is ready to stream to. Create a new live.',
      code: 'LIVE_DESTINATION_NOT_READY',
    });
    const session = store.sessions[0];
    if (session) session.status = 'ended';
    expect(await service.mintPairing(caller, sessionId)).toEqual({
      ok: false,
      status: 409,
      message: 'This live session has ended. Create a new live to get a pairing code.',
      code: 'LIVE_SESSION_ENDED',
    });
  });

  it('rejects an unknown pairing code', async () => {
    const { service } = await createdYouTubeLive();
    expect(await service.exchange('pe-live-unknown-code')).toEqual({
      ok: false,
      status: 401,
      message: 'Pairing code is invalid or expired.',
      code: 'LIVE_PAIRING_INVALID',
    });
  });

  it('refuses exchange after the session ended even with a fresh code', async () => {
    const { store, service, pairingCode } = await createdYouTubeLive();
    const session = store.sessions[0];
    if (session) session.status = 'ended';
    expect(await service.exchange(pairingCode)).toEqual({
      ok: false,
      status: 409,
      message: 'This live session has ended. Create a new live.',
      code: 'LIVE_SESSION_ENDED',
    });
  });

  it('refuses exchange when no ready destination has a stored connection', async () => {
    const { store, service, pairingCode } = await createdYouTubeLive();
    const destination = store.destinations[0];
    if (destination) destination.encrypted_connection = null;
    expect(await service.exchange(pairingCode)).toEqual({
      ok: false,
      status: 409,
      message: 'No destination is ready to stream to. Create a new live.',
      code: 'LIVE_DESTINATION_NOT_READY',
    });
    expect(store.sessions[0]?.status).toBe('created');
  });
});

describe('LiveService YouTube limits', () => {
  function heldService(store: FakeStore, heldCall: 'liveCreate' | 'liveEnd') {
    const fetchFn = providerFetch();
    const callYouTube = vi.fn(async (request: { call: string }, run: () => Promise<unknown>) => {
      if (request.call === heldCall) throw new Error('YouTube is on hold. Try again after 10:04 UTC.');
      return run();
    });
    return { service: makeService(store, fetchFn, callYouTube as never), fetchFn, callYouTube };
  }

  function youtubeCalls(fetchFn: ReturnType<typeof providerFetch>): number {
    return fetchFn.mock.calls.filter(([url]) => new URL(url).hostname === 'youtube.googleapis.com').length;
  }

  it('creates the other destinations and says why YouTube was not called', async () => {
    const store = new FakeStore();
    const { service, fetchFn, callYouTube } = heldService(store, 'liveCreate');
    const outcome = await service.create(caller, { title: 'Live', destinations: allDestinations });
    if (!outcome.ok) throw new Error('create failed');
    expect(youtubeCalls(fetchFn)).toBe(0);
    expect(callYouTube).toHaveBeenCalledExactlyOnceWith(
      { call: 'liveCreate', userId: USER, target: 'channel-1' },
      expect.any(Function),
      NOW,
    );
    expect(outcome.value.session.destinations).toEqual([
      expect.objectContaining({ provider: 'youtube', status: 'failed', error: 'YouTube is on hold. Try again after 10:04 UTC.' }),
      expect.objectContaining({ provider: 'facebook', status: 'ready' }),
    ]);
  });

  it('keeps the live open and says why YouTube was not asked to end it', async () => {
    const store = new FakeStore();
    const { service, fetchFn, callYouTube } = heldService(store, 'liveEnd');
    const created = await service.create(caller, { title: 'Live', destinations: allDestinations });
    if (!created.ok) throw new Error('create failed');
    const callsBefore = youtubeCalls(fetchFn);
    const ended = await service.end(caller, created.value.session.id);
    if (!ended.ok) throw new Error('end failed');
    expect(youtubeCalls(fetchFn)).toBe(callsBefore);
    expect(callYouTube).toHaveBeenLastCalledWith(
      { call: 'liveEnd', userId: USER, target: 'broadcast-1' },
      expect.any(Function),
      NOW,
    );
    expect(ended.value.session.status).not.toBe('ended');
    expect(ended.value.session.destinations).toEqual([
      expect.objectContaining({ provider: 'youtube', status: 'ready', error: 'YouTube is on hold. Try again after 10:04 UTC.' }),
      expect.objectContaining({ provider: 'facebook', status: 'ended' }),
    ]);
  });
});

describe('LiveService.end failures', () => {
  it('answers 404 for an unknown session', async () => {
    const service = makeService(new FakeStore());
    expect(await service.end(caller, '99999999-8888-4777-8666-555555555555')).toMatchObject({
      ok: false,
      status: 404,
      code: 'LIVE_SESSION_NOT_FOUND',
    });
  });

  it('ends the session while a failed destination stays failed', async () => {
    const store = new FakeStore();
    const service = makeService(store, providerFetch(true));
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [
        { provider: 'youtube', accountId: 'channel-1' },
        { provider: 'facebook', accountId: 'page-1' },
      ],
    });
    if (!outcome.ok) throw new Error('create failed');
    const ended = await service.end(caller, outcome.value.session.id);
    expect(ended.ok).toBe(true);
    if (!ended.ok) return;
    expect(ended.value.session.status).toBe('ended');
    const byProvider = new Map(ended.value.session.destinations.map((destination) => [destination.provider, destination]));
    expect(byProvider.get('youtube')?.status).toBe('ended');
    expect(byProvider.get('facebook')?.status).toBe('failed');
  });

  it('keeps the session open and records the error when the provider live id is missing', async () => {
    const store = new FakeStore();
    const service = makeService(store);
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    if (!outcome.ok) throw new Error('create failed');
    const destination = store.destinations[0];
    if (destination) destination.external_id = null;
    const ended = await service.end(caller, outcome.value.session.id);
    expect(ended.ok).toBe(true);
    if (!ended.ok) return;
    expect(ended.value.session.status).toBe('created');
    expect(ended.value.session.destinations[0]?.status).toBe('ready');
    expect(ended.value.session.destinations[0]?.error).toContain('YouTube live id is missing');
  });

  it('keeps the session open with a scrubbed error when the provider refuses to end', async () => {
    const store = new FakeStore();
    const base = providerFetch();
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes('/liveBroadcasts/transition')) {
        return jsonResponse({ error: { message: 'quota rtmps://a.rtmps.youtube.com/live2/yt-key' } }, 500);
      }
      return base(url, init);
    });
    const service = makeService(store, fetchFn as never);
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    if (!outcome.ok) throw new Error('create failed');
    const ended = await service.end(caller, outcome.value.session.id);
    expect(ended.ok).toBe(true);
    if (!ended.ok) return;
    expect(ended.value.session.status).toBe('created');
    expect(ended.value.session.destinations[0]?.error).toContain('quota');
    expect(ended.value.session.destinations[0]?.error).not.toContain('yt-key');
    expect(store.sessions[0]).toMatchObject({ pairing_code_hash: null, pairing_expires_at: null });
  });

  it('answers 500 when the ended session cannot be reloaded', async () => {
    const store = new FakeStore();
    const service = makeService(store);
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    if (!outcome.ok) throw new Error('create failed');
    const original = store.getSession.bind(store);
    let calls = 0;
    store.getSession = async (userId: string, id: string) => {
      calls += 1;
      return calls === 1 ? original(userId, id) : null;
    };
    expect(await service.end(caller, outcome.value.session.id)).toEqual({
      ok: false,
      status: 500,
      message: 'Failed to load the live session.',
      code: 'INTERNAL_ERROR',
    });
  });
});

describe('LiveService default wiring', () => {
  it('encrypts connections with the token key and exchanges them back', async () => {
    const original = process.env.TOKEN_ENCRYPTION_KEY;
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32).toString('base64');
    try {
      const store = new FakeStore();
      const service = new LiveService({
        store,
        accessToken: async () => 'provider-token',
        accessActive: async () => true,
        callYouTube: directYouTubeCall,
        fetchFn: providerFetch() as never,
      });
      const outcome = await service.create(caller, {
        title: 'Live',
        destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
      });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok || outcome.value.pairingCode === undefined) return;
      expect(new Date(outcome.value.pairingExpiresAt as string).getTime()).toBeGreaterThan(Date.now());
      for (const destination of store.destinations) {
        expect(destination.encrypted_connection).not.toContain('yt-key');
      }
      const exchanged = await service.exchange(outcome.value.pairingCode);
      expect(exchanged.ok).toBe(true);
      if (!exchanged.ok) return;
      expect(exchanged.value.connections).toEqual([
        { provider: 'youtube', streamUrl: 'rtmps://a.rtmps.youtube.com/live2', streamKey: 'yt-key' },
      ]);
    } finally {
      if (original === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
      else process.env.TOKEN_ENCRYPTION_KEY = original;
    }
  });
});

describe('LiveService.create partial-failure cleanup', () => {
  it('marks the session failed when inserting destinations throws, so the next create is not blocked', async () => {
    const store = new FakeStore();
    const original = store.insertDestinations.bind(store);
    let failOnce = true;
    store.insertDestinations = async (rows) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('connection reset');
      }
      return original(rows);
    };
    const service = makeService(store);
    await expect(
      service.create(caller, { title: 'Live', destinations: [{ provider: 'youtube', accountId: 'channel-1' }] }),
    ).rejects.toThrow('connection reset');
    expect(store.sessions[0]?.status).toBe('failed');
    expect(store.sessions[0]?.ended_at).toBe(NOW.toISOString());
    const retry = await service.create(caller, {
      title: 'Live again',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(retry.ok).toBe(true);
  });

  it('marks the session failed when recording a destination failure throws', async () => {
    const store = new FakeStore();
    store.updateDestination = async () => {
      throw new Error('write failed');
    };
    const service = makeService(store);
    await expect(
      service.create(caller, { title: 'Live', destinations: [{ provider: 'youtube', accountId: 'unknown-channel' }] }),
    ).rejects.toThrow('write failed');
    expect(store.sessions[0]?.status).toBe('failed');
  });

  it('marks the session failed when it cannot be reloaded after the pairing code is issued', async () => {
    const store = new FakeStore();
    store.getSession = async () => null;
    const outcome = await makeService(store).create(caller, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(outcome).toMatchObject({ ok: false, status: 500, code: 'INTERNAL_ERROR' });
    expect(store.sessions[0]?.status).toBe('failed');
  });

  it('still rethrows the original error when marking the session failed also fails', async () => {
    const store = new FakeStore();
    store.insertDestinations = async () => {
      throw new Error('connection reset');
    };
    store.updateSession = async () => {
      throw new Error('write failed');
    };
    const service = makeService(store);
    await expect(
      service.create(caller, { title: 'Live', destinations: [{ provider: 'youtube', accountId: 'channel-1' }] }),
    ).rejects.toThrow('connection reset');
  });
});

describe('LiveService failed-session cleanup', () => {
  it('ends ready destinations and wipes connections when ending a failed session', async () => {
    const store = new FakeStore();
    const fetchFn = providerFetch();
    const service = makeService(store, fetchFn);
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [
        { provider: 'youtube', accountId: 'channel-1' },
        { provider: 'facebook', accountId: 'page-1' },
      ],
    });
    if (!outcome.ok) throw new Error('create failed');
    const session = store.sessions[0];
    if (session) session.status = 'failed';
    const ended = await service.end(caller, outcome.value.session.id);
    expect(ended.ok).toBe(true);
    if (!ended.ok) return;
    expect(ended.value.session.status).toBe('ended');
    expect(ended.value.session.destinations.every((destination) => destination.status === 'ended')).toBe(true);
    for (const destination of store.destinations) {
      expect(destination.encrypted_connection).toBeNull();
    }
    const urls = fetchFn.mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes('broadcastStatus=complete'))).toBe(true);
    expect(urls.some((url) => url.includes('/fb-live-1'))).toBe(true);
  });

  it('keeps a failed session retryable when a provider end fails', async () => {
    const store = new FakeStore();
    const base = providerFetch();
    let failEnd = true;
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      if (failEnd && url.includes('/liveBroadcasts/transition')) {
        return jsonResponse({ error: { message: 'quota' } }, 500);
      }
      return base(url, init);
    });
    const service = makeService(store, fetchFn as never);
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    if (!outcome.ok) throw new Error('create failed');
    const session = store.sessions[0];
    if (session) session.status = 'failed';
    const first = await service.end(caller, outcome.value.session.id);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.session.status).toBe('failed');
    expect(first.value.session.destinations[0]?.status).toBe('ready');
    failEnd = false;
    const second = await service.end(caller, outcome.value.session.id);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.session.status).toBe('ended');
    expect(store.destinations[0]?.encrypted_connection).toBeNull();
  });

  it('ends the provider live when persisting the ready destination fails', async () => {
    const store = new FakeStore();
    const original = store.updateDestination.bind(store);
    let failOnce = true;
    store.updateDestination = async (id, userId, patch) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('write failed');
      }
      return original(id, userId, patch);
    };
    const fetchFn = providerFetch();
    const service = makeService(store, fetchFn);
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.session.status).toBe('failed');
    expect(outcome.value.session.destinations[0]?.status).toBe('failed');
    expect(outcome.value.session.destinations[0]?.error).toContain('write failed');
    const urls = fetchFn.mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes('broadcastStatus=complete'))).toBe(true);
    expect(store.destinations[0]?.encrypted_connection).toBeNull();
  });
});

describe('LiveService create cleanup end failure', () => {
  it('keeps the destination ready and retryable when cleanup cannot end the provider live', async () => {
    const store = new FakeStore();
    const original = store.updateDestination.bind(store);
    let failOnce = true;
    store.updateDestination = async (id, userId, patch) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('write failed');
      }
      return original(id, userId, patch);
    };
    const base = providerFetch();
    let failEnd = true;
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      if (failEnd && url.includes('/liveBroadcasts/transition')) {
        return jsonResponse({ error: { message: 'quota' } }, 500);
      }
      return base(url, init);
    });
    const service = makeService(store, fetchFn as never);
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.session.status).toBe('failed');
    expect(outcome.value.pairingCode).toBeUndefined();
    expect(outcome.value.session.destinations[0]?.status).toBe('ready');
    expect(outcome.value.session.destinations[0]?.error).toContain('write failed');
    expect(store.destinations[0]?.status).toBe('ready');
    expect(store.destinations[0]?.external_id).toBe('broadcast-1');
    expect(store.destinations[0]?.encrypted_connection).toBeNull();
    const mint = await service.mintPairing(caller, outcome.value.session.id);
    expect(mint).toMatchObject({ ok: false, status: 409, code: 'LIVE_SESSION_ENDED' });
    failEnd = false;
    const ended = await service.end(caller, outcome.value.session.id);
    expect(ended.ok).toBe(true);
    if (!ended.ok) return;
    expect(ended.value.session.status).toBe('ended');
    expect(store.destinations[0]?.status).toBe('ended');
  });
});

describe('LiveService thrown-create provider cleanup', () => {
  it('ends ready provider lives when issuing the pairing code throws', async () => {
    const store = new FakeStore();
    const original = store.updateSession.bind(store);
    store.updateSession = async (id, userId, patch) => {
      if (patch.pairing_code_hash !== undefined && patch.pairing_code_hash !== null) {
        throw new Error('write failed');
      }
      return original(id, userId, patch);
    };
    const fetchFn = providerFetch();
    const service = makeService(store, fetchFn);
    await expect(
      service.create(caller, {
        title: 'Live',
        destinations: [
          { provider: 'youtube', accountId: 'channel-1' },
          { provider: 'facebook', accountId: 'page-1' },
        ],
      }),
    ).rejects.toThrow('write failed');
    expect(store.sessions[0]?.status).toBe('failed');
    for (const destination of store.destinations) {
      expect(destination.status).toBe('ended');
      expect(destination.encrypted_connection).toBeNull();
    }
    const urls = fetchFn.mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes('broadcastStatus=complete'))).toBe(true);
    expect(urls.some((url) => url.includes('/fb-live-1'))).toBe(true);
  });

  it('ends ready provider lives when the session cannot be reloaded after pairing', async () => {
    const store = new FakeStore();
    store.getSession = async () => null;
    const fetchFn = providerFetch();
    const outcome = await makeService(store, fetchFn).create(caller, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(outcome).toMatchObject({ ok: false, status: 500, code: 'INTERNAL_ERROR' });
    expect(store.sessions[0]?.status).toBe('failed');
    expect(store.destinations[0]?.status).toBe('ended');
    expect(store.destinations[0]?.encrypted_connection).toBeNull();
    const urls = fetchFn.mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes('broadcastStatus=complete'))).toBe(true);
  });

  it('ends the provider live when encrypting its connection fails', async () => {
    const store = new FakeStore();
    const fetchFn = providerFetch();
    const service = new LiveService({
      store,
      accessToken: async () => 'provider-token',
      accessActive: async () => true,
      callYouTube: directYouTubeCall,
      fetchFn: fetchFn as never,
      now: () => NOW,
      encryptConnection: () => {
        throw new Error('encryption key unavailable');
      },
      decryptConnection: () => ({ streamUrl: 'rtmp://live.example/live', streamKey: 'live-key' }),
    });
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [{ provider: 'youtube', accountId: 'channel-1' }],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.session.status).toBe('failed');
    expect(outcome.value.session.destinations[0]?.status).toBe('failed');
    expect(outcome.value.session.destinations[0]?.error).toContain('encryption key unavailable');
    const urls = fetchFn.mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes('broadcastStatus=complete'))).toBe(true);
    expect(store.destinations[0]?.encrypted_connection).toBeNull();
  });
});

describe('LiveService.exchange validation before claim', () => {
  async function createdLive() {
    const store = new FakeStore();
    const service = makeService(store);
    const outcome = await service.create(caller, {
      title: 'Live',
      destinations: [
        { provider: 'youtube', accountId: 'channel-1' },
        { provider: 'facebook', accountId: 'page-1' },
      ],
    });
    if (!outcome.ok || outcome.value.pairingCode === undefined) throw new Error('create failed');
    return { store, service, pairingCode: outcome.value.pairingCode };
  }

  it('does not consume the code when the session has ended', async () => {
    const { store, service, pairingCode } = await createdLive();
    const session = store.sessions[0];
    if (session) session.status = 'ended';
    expect(await service.exchange(pairingCode)).toMatchObject({ ok: false, status: 409 });
    expect(store.sessions[0]?.pairing_used_at).toBeNull();
    if (session) session.status = 'created';
    expect((await service.exchange(pairingCode)).ok).toBe(true);
  });

  it('does not consume the code when no destination is ready', async () => {
    const { store, service, pairingCode } = await createdLive();
    for (const destination of store.destinations) destination.encrypted_connection = null;
    expect(await service.exchange(pairingCode)).toMatchObject({
      ok: false,
      status: 409,
      code: 'LIVE_DESTINATION_NOT_READY',
    });
    expect(store.sessions[0]?.pairing_used_at).toBeNull();
  });

  it('skips a destination whose stored connection cannot be decrypted', async () => {
    const { store, service, pairingCode } = await createdLive();
    const facebook = store.destinations.find((destination) => destination.provider === 'facebook');
    if (facebook) facebook.encrypted_connection = 'enc:not-json';
    const exchanged = await service.exchange(pairingCode);
    expect(exchanged.ok).toBe(true);
    if (!exchanged.ok) return;
    expect(exchanged.value.connections).toEqual([
      { provider: 'youtube', streamUrl: 'rtmps://a.rtmps.youtube.com/live2', streamKey: 'yt-key' },
    ]);
  });

  it('answers not-ready without consuming the code when every connection is unreadable', async () => {
    const { store, service, pairingCode } = await createdLive();
    for (const destination of store.destinations) destination.encrypted_connection = 'enc:not-json';
    expect(await service.exchange(pairingCode)).toMatchObject({
      ok: false,
      status: 409,
      code: 'LIVE_DESTINATION_NOT_READY',
    });
    expect(store.sessions[0]?.pairing_used_at).toBeNull();
  });
});

describe('LiveService after an account is disconnected or the access ends', () => {
  const NOT_READY = { ok: false, status: 409, code: 'LIVE_DESTINATION_NOT_READY' };
  const NO_ACCESS = { ok: false, status: 402, code: 'BETA_ACCESS_REQUIRED' };

  async function createdLive(destinations = allDestinations, fetchFn = providerFetch()) {
    const store = new FakeStore();
    const access = { active: true };
    const service = makeService(store, fetchFn, directYouTubeCall, async () => access.active);
    const outcome = await service.create(caller, { title: 'Live', destinations });
    if (!outcome.ok || outcome.value.pairingCode === undefined) throw new Error('create failed');
    const urls = () => fetchFn.mock.calls.map((call) => String(call[0]));
    return { store, access, service, urls, sessionId: outcome.value.session.id, pairingCode: outcome.value.pairingCode };
  }

  it('hands out only the connections of accounts that are still connected', async () => {
    const { store, service, pairingCode } = await createdLive();
    store.accounts.delete('facebook:page-1');
    const exchanged = await service.exchange(pairingCode);
    if (!exchanged.ok) throw new Error('exchange failed');
    expect(exchanged.value.connections.map((connection) => connection.provider)).toEqual(['youtube']);
  });

  it('refuses pairing and exchange when no account of the live is connected, without using up the code', async () => {
    const { store, service, sessionId, pairingCode } = await createdLive();
    store.accounts.clear();
    expect(await service.exchange(pairingCode)).toMatchObject(NOT_READY);
    expect(store.sessions[0]?.pairing_used_at).toBeNull();
    expect(await service.mintPairing(caller, sessionId)).toMatchObject(NOT_READY);
  });

  it('refuses pairing and exchange after the access of the owner ends, without using up the code', async () => {
    const { store, access, service, sessionId, pairingCode } = await createdLive();
    access.active = false;
    expect(await service.exchange(pairingCode)).toMatchObject(NO_ACCESS);
    expect(store.sessions[0]?.pairing_used_at).toBeNull();
    expect(await service.mintPairing(caller, sessionId)).toMatchObject(NO_ACCESS);
    access.active = true;
    expect((await service.exchange(pairingCode)).ok).toBe(true);
  });

  it('ends the live of the disconnected account, clears its key and closes the session', async () => {
    const { store, service, urls, pairingCode } = await createdLive([{ provider: 'youtube' as const, accountId: 'channel-1' }]);
    await service.endForAccount(caller, 'youtube', 'channel-1');
    expect(urls().some((url) => url.includes('broadcastStatus=complete'))).toBe(true);
    expect(store.destinations[0]).toMatchObject({ status: 'ended', encrypted_connection: null });
    expect(store.sessions[0]).toMatchObject({ status: 'ended', ended_at: NOW.toISOString(), pairing_code_hash: null });
    expect(await service.exchange(pairingCode)).toMatchObject({ ok: false, status: 401 });
  });

  it('keeps the other accounts of the live streaming', async () => {
    const { store, service, sessionId } = await createdLive();
    await service.endForAccount(caller, 'youtube', 'channel-1');
    expect(store.destinations.map((destination) => destination.status)).toEqual(['ended', 'ready']);
    expect(store.sessions[0]).toMatchObject({ status: 'created', pairing_code_hash: null });
    expect((await service.mintPairing(caller, sessionId)).ok).toBe(true);
  });

  it('clears the key and frees the user for a new live even when the provider refuses to end it', async () => {
    const base = providerFetch();
    const refusing = vi.fn(async (url: string, init: RequestInit) =>
      url.includes('broadcastStatus=complete') ? jsonResponse({ error: { message: 'backend error' } }, 500) : base(url, init),
    );
    const { store, service } = await createdLive([{ provider: 'youtube' as const, accountId: 'channel-1' }], refusing);
    await service.endForAccount(caller, 'youtube', 'channel-1');
    expect(store.destinations[0]).toMatchObject({ status: 'failed', encrypted_connection: null });
    expect(store.destinations[0]?.error).toContain('End it on YouTube');
    expect(store.sessions[0]).toMatchObject({ status: 'ended', pairing_code_hash: null });
  });

  it('closes the session when the disconnected account only has a pending destination', async () => {
    const { store, service, urls, pairingCode } = await createdLive([
      { provider: 'youtube' as const, accountId: 'channel-1' },
    ]);
    const destination = store.destinations[0];
    if (destination) {
      destination.status = 'pending';
      destination.external_id = null;
      destination.external_stream_id = null;
    }
    await service.endForAccount(caller, 'youtube', 'channel-1');
    expect(urls().some((url) => url.includes('broadcastStatus=complete'))).toBe(false);
    expect(store.destinations[0]).toMatchObject({ status: 'failed', encrypted_connection: null });
    expect(store.destinations[0]?.error).toContain('disconnected before its live started');
    expect(store.sessions[0]).toMatchObject({ status: 'ended', pairing_code_hash: null });
    expect(await service.exchange(pairingCode)).toMatchObject({ ok: false, status: 401 });
  });

  it('hands out only the connections of ready destinations', async () => {
    const { store, service, pairingCode } = await createdLive();
    Object.assign(store.destinations[0] ?? {}, { status: 'failed' });
    const exchanged = await service.exchange(pairingCode);
    if (!exchanged.ok) throw new Error('exchange failed');
    expect(exchanged.value.connections.map((connection) => connection.provider)).toEqual(['facebook']);
  });

  it('touches nothing for an account that has no live', async () => {
    const { store, service } = await createdLive();
    await service.endForAccount(caller, 'youtube', 'channel-2');
    await service.endForAccount({ userId: 'user-2' }, 'youtube', 'channel-1');
    expect(store.destinations.every((destination) => destination.status === 'ready')).toBe(true);
    expect(store.sessions[0]?.pairing_code_hash).not.toBeNull();
  });
});
