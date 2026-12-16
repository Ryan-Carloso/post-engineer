import 'server-only';

import crypto from 'crypto';
import type {
  CreateLiveBody,
  ExchangePairingResponse,
  LiveProvider,
  LiveSessionResponse,
  LiveSessionView,
  PairingCodeResponse,
  SetRumbleLiveKeyBody,
  SetRumbleLiveKeyResponse,
} from '@/lib/contracts/live';
import {
  createFacebookLive,
  createKickLive,
  createYouTubeLive,
  endFacebookLive,
  endYouTubeLive,
  type CreatedProviderLive,
  type LiveConnection,
  type LiveFetch,
} from '@/lib/live-providers';
import { liveErrorMessage } from '@/lib/live-scrub';
import type { LiveDestinationRow, LiveSessionRow, LiveSessionWithDestinations, LiveStore } from '@/lib/live-store';
import { decryptJson, encryptJson } from '@/lib/token-crypto';

const PAIRING_CODE_TTL_MS = 15 * 60_000;

function hasStoredConnection(destination: LiveDestinationRow): boolean {
  return destination.status === 'ready' && destination.encrypted_connection !== null;
}

export interface LiveCaller {
  userId: string;
  scopedPersonaIds: string[] | null;
}

type LiveFailureCode =
  | 'LIVE_SESSION_NOT_FOUND'
  | 'LIVE_ALREADY_ACTIVE'
  | 'LIVE_PAIRING_INVALID'
  | 'LIVE_SESSION_ENDED'
  | 'LIVE_DESTINATION_NOT_READY'
  | 'LIVE_ACCOUNT_NOT_FOUND'
  | 'PERSONA_SCOPE_DENIED'
  | 'PERSONA_NOT_FOUND'
  | 'INTERNAL_ERROR';

export type LiveOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; message: string; code: LiveFailureCode };

export interface LiveServiceDeps {
  store: LiveStore;
  accessToken: (userId: string, provider: Exclude<LiveProvider, 'rumble'>, accountId: string) => Promise<string>;
  fetchFn?: LiveFetch;
  now?: () => Date;
  encryptConnection?: (connection: LiveConnection) => string;
  decryptConnection?: (encrypted: string) => LiveConnection;
}

function failure<T>(status: number, message: string, code: LiveFailureCode): LiveOutcome<T> {
  return { ok: false, status, message, code };
}

function sessionView(found: LiveSessionWithDestinations): LiveSessionView {
  const session = found.session;
  const destinations = found.destinations.map((destination) => {
    const provider = destination.provider;
    const accountId = destination.provider_account_id;
    const status = destination.status;
    const permalink = destination.permalink;
    const error = destination.error;
    return { provider, accountId, status, permalink, error };
  });
  const id = session.id;
  const title = session.title;
  const description = session.description;
  const personaId = session.persona_id;
  const status = session.status;
  const createdAt = session.created_at;
  const startedAt = session.started_at;
  const endedAt = session.ended_at;
  return { id, title, description, personaId, status, createdAt, startedAt, endedAt, destinations };
}

function hashPairingCode(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}

function mintPairingCode(): string {
  return `pe-live-${crypto.randomBytes(24).toString('base64url')}`;
}

function defaultEncrypt(connection: LiveConnection): string {
  return encryptJson({ streamUrl: connection.streamUrl, streamKey: connection.streamKey });
}

function defaultDecrypt(encrypted: string): LiveConnection {
  const parsed = decryptJson(encrypted);
  const streamUrl = parsed.streamUrl;
  const streamKey = parsed.streamKey;
  if (typeof streamUrl !== 'string' || streamUrl === '' || typeof streamKey !== 'string' || streamKey === '') {
    throw new Error('Stored live connection is unreadable.');
  }
  return { streamUrl, streamKey };
}

function scopeAllowsSession(caller: LiveCaller, session: LiveSessionRow): boolean {
  if (caller.scopedPersonaIds === null) return true;
  return session.persona_id !== null && caller.scopedPersonaIds.includes(session.persona_id);
}

const PROVIDER_LABEL: Record<LiveProvider, string> = {
  youtube: 'YouTube',
  facebook: 'Facebook',
  rumble: 'Rumble',
  kick: 'Kick',
};

export class LiveService {
  private readonly deps: LiveServiceDeps;

  constructor(deps: LiveServiceDeps) {
    this.deps = deps;
  }

  private now(): Date {
    return this.deps.now === undefined ? new Date() : this.deps.now();
  }

  private encrypt(connection: LiveConnection): string {
    return this.deps.encryptConnection === undefined
      ? defaultEncrypt(connection)
      : this.deps.encryptConnection(connection);
  }

  private decrypt(encrypted: string): LiveConnection {
    return this.deps.decryptConnection === undefined
      ? defaultDecrypt(encrypted)
      : this.deps.decryptConnection(encrypted);
  }

  private async checkCreateScope(
    caller: LiveCaller,
    body: CreateLiveBody,
    personaId: string | null,
  ): Promise<LiveOutcome<LiveSessionResponse> | null> {
    const store = this.deps.store;
    if (caller.scopedPersonaIds !== null) {
      if (personaId === null || !caller.scopedPersonaIds.includes(personaId)) {
        return failure(403, 'This API key cannot access this persona.', 'PERSONA_SCOPE_DENIED');
      }
      for (const destination of body.destinations) {
        const bound = await store.accountBoundToPersona(personaId, destination.provider, destination.accountId);
        if (!bound) {
          return failure(
            403,
            `The ${PROVIDER_LABEL[destination.provider]} account is not bound to this persona.`,
            'PERSONA_SCOPE_DENIED',
          );
        }
      }
    }
    if (personaId !== null && !(await store.personaExists(caller.userId, personaId))) {
      return failure(404, 'Persona not found.', 'PERSONA_NOT_FOUND');
    }
    return null;
  }

  async create(caller: LiveCaller, body: CreateLiveBody): Promise<LiveOutcome<LiveSessionResponse>> {
    const store = this.deps.store;
    const personaId = body.personaId === undefined ? null : body.personaId;
    const scopeFailure = await this.checkCreateScope(caller, body, personaId);
    if (scopeFailure !== null) return scopeFailure;
    const active = await store.findActiveSession(caller.userId);
    if (active !== null) {
      return failure(409, 'A live session is already active. End it before creating another.', 'LIVE_ALREADY_ACTIVE');
    }
    let session: LiveSessionRow;
    try {
      session = await store.insertSession({
        user_id: caller.userId,
        persona_id: personaId,
        title: body.title,
        description: body.description === undefined ? '' : body.description,
        status: 'created',
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes('live_sessions_one_active_per_user_idx')) {
        return failure(409, 'A live session is already active. End it before creating another.', 'LIVE_ALREADY_ACTIVE');
      }
      throw error;
    }
    try {
      return await this.finishCreate(caller, body, session);
    } catch (error) {
      const found = await store.getSession(caller.userId, session.id).catch(() => null);
      await this.endReadyDestinations(caller.userId, found === null ? [] : found.destinations);
      await this.failSession(caller.userId, session.id);
      throw error;
    }
  }

  private async endReadyDestinations(userId: string, destinations: LiveDestinationRow[]): Promise<void> {
    for (const destination of destinations) {
      if (destination.status === 'ready') {
        await this.endDestination(userId, destination).catch(() => null);
      }
    }
  }

  private async failSession(userId: string, sessionId: string): Promise<void> {
    await this.deps.store
      .updateSession(sessionId, userId, { status: 'failed', ended_at: this.now().toISOString() })
      .catch(() => null);
  }

  private async finishCreate(
    caller: LiveCaller,
    body: CreateLiveBody,
    session: LiveSessionRow,
  ): Promise<LiveOutcome<LiveSessionResponse>> {
    const store = this.deps.store;
    const destinations = await store.insertDestinations(
      body.destinations.map((destination) => ({
        session_id: session.id,
        user_id: caller.userId,
        provider: destination.provider,
        provider_account_id: destination.accountId,
        status: 'pending' as const,
      })),
    );
    const settled: LiveDestinationRow[] = [];
    for (const destination of destinations) {
      const requested = body.destinations.find((item) => item.provider === destination.provider);
      settled.push(
        await this.prepareDestination(caller.userId, session, destination, requested?.categoryId),
      );
    }
    const ready = settled.filter((destination) => hasStoredConnection(destination));
    if (ready.length === 0) {
      await this.failSession(caller.userId, session.id);
      const found = await store.getSession(caller.userId, session.id);
      if (found === null) return failure(500, 'Failed to load the live session.', 'INTERNAL_ERROR');
      return { ok: true, value: { success: true, session: sessionView(found) } };
    }
    const pairing = await this.issuePairingCode(caller.userId, session.id);
    const found = await store.getSession(caller.userId, session.id);
    if (found === null) {
      await this.endReadyDestinations(caller.userId, settled);
      await this.failSession(caller.userId, session.id);
      return failure(500, 'Failed to load the live session.', 'INTERNAL_ERROR');
    }
    return {
      ok: true,
      value: {
        success: true,
        session: sessionView(found),
        pairingCode: pairing.pairingCode,
        pairingExpiresAt: pairing.pairingExpiresAt,
      },
    };
  }

  private async prepareDestination(
    userId: string,
    session: LiveSessionRow,
    destination: LiveDestinationRow,
    categoryId?: number,
  ): Promise<LiveDestinationRow> {
    const store = this.deps.store;
    let created: CreatedProviderLive | null = null;
    try {
      const exists = await store.accountExists(userId, destination.provider, destination.provider_account_id);
      if (!exists) {
        throw new Error(
          `The ${PROVIDER_LABEL[destination.provider]} account is not connected. Connect it first, then create the live again.`,
        );
      }
      created = await this.createOnProvider(userId, session, destination, categoryId);
      const patch = {
        external_id: created.externalId,
        external_stream_id: created.externalStreamId,
        status: 'ready' as const,
        encrypted_connection: this.encrypt(created.connection),
        permalink: created.permalink,
        error: null,
      };
      await store.updateDestination(destination.id, userId, patch);
      return { ...destination, ...patch };
    } catch (error) {
      const message = liveErrorMessage(error);
      if (created !== null) {
        const retryable = {
          ...destination,
          external_id: created.externalId,
          external_stream_id: created.externalStreamId,
          status: 'ready' as const,
          encrypted_connection: null,
          error: message,
        };
        const ended = await this.endDestination(userId, retryable).catch(() => false);
        if (!ended) {
          await store
            .updateDestination(destination.id, userId, {
              external_id: retryable.external_id,
              external_stream_id: retryable.external_stream_id,
              status: 'ready',
              encrypted_connection: null,
              error: message,
            })
            .catch(() => null);
          return retryable;
        }
      }
      const patch = { status: 'failed' as const, error: message, encrypted_connection: null };
      await store.updateDestination(destination.id, userId, patch);
      return { ...destination, ...patch };
    }
  }

  private async createOnProvider(
    userId: string,
    session: LiveSessionRow,
    destination: LiveDestinationRow,
    categoryId?: number,
  ): Promise<CreatedProviderLive> {
    if (destination.provider === 'rumble') {
      const encrypted = await this.deps.store.getRumbleConnection(userId, destination.provider_account_id);
      if (encrypted === undefined) {
        throw new Error('The Rumble account is not connected. Connect it first, then create the live again.');
      }
      if (encrypted === null) {
        throw new Error(
          'No Rumble static stream key is saved for this account. Save the static stream URL and key first, then create the live again.',
        );
      }
      const connection = this.decrypt(encrypted);
      return { externalId: destination.provider_account_id, externalStreamId: null, permalink: null, connection };
    }
    const accessToken = await this.deps.accessToken(userId, destination.provider, destination.provider_account_id);
    const input = {
      accessToken,
      accountId: destination.provider_account_id,
      title: session.title,
      description: session.description,
      now: this.now(),
      fetchFn: this.deps.fetchFn,
    };
    if (destination.provider === 'youtube') return createYouTubeLive(input);
    if (destination.provider === 'kick') {
      return createKickLive(categoryId === undefined ? input : { ...input, categoryId });
    }
    return createFacebookLive(input);
  }

  private async issuePairingCode(
    userId: string,
    sessionId: string,
  ): Promise<{ pairingCode: string; pairingExpiresAt: string }> {
    const pairingCode = mintPairingCode();
    const pairingExpiresAt = new Date(this.now().getTime() + PAIRING_CODE_TTL_MS).toISOString();
    await this.deps.store.updateSession(sessionId, userId, {
      pairing_code_hash: hashPairingCode(pairingCode),
      pairing_expires_at: pairingExpiresAt,
      pairing_used_at: null,
    });
    return { pairingCode, pairingExpiresAt };
  }

  async get(caller: LiveCaller, id: string): Promise<LiveOutcome<LiveSessionResponse>> {
    const found = await this.deps.store.getSession(caller.userId, id);
    if (found === null || !scopeAllowsSession(caller, found.session)) {
      return failure(404, 'Live session not found.', 'LIVE_SESSION_NOT_FOUND');
    }
    return { ok: true, value: { success: true, session: sessionView(found) } };
  }

  async mintPairing(caller: LiveCaller, id: string): Promise<LiveOutcome<PairingCodeResponse>> {
    const found = await this.deps.store.getSession(caller.userId, id);
    if (found === null || !scopeAllowsSession(caller, found.session)) {
      return failure(404, 'Live session not found.', 'LIVE_SESSION_NOT_FOUND');
    }
    if (found.session.status !== 'created' && found.session.status !== 'live') {
      return failure(409, 'This live session has ended. Create a new live to get a pairing code.', 'LIVE_SESSION_ENDED');
    }
    if (!found.destinations.some((destination) => hasStoredConnection(destination))) {
      return failure(409, 'No destination is ready to stream to. Create a new live.', 'LIVE_DESTINATION_NOT_READY');
    }
    const pairing = await this.issuePairingCode(caller.userId, id);
    return {
      ok: true,
      value: {
        success: true,
        sessionId: id,
        pairingCode: pairing.pairingCode,
        pairingExpiresAt: pairing.pairingExpiresAt,
      },
    };
  }

  async exchange(pairingCode: string): Promise<LiveOutcome<ExchangePairingResponse>> {
    const store = this.deps.store;
    const hash = hashPairingCode(pairingCode);
    const found = await store.getSessionByPairingHash(hash);
    if (found === null) return failure(401, 'Pairing code is invalid or expired.', 'LIVE_PAIRING_INVALID');
    if (found.session.status !== 'created' && found.session.status !== 'live') {
      return failure(409, 'This live session has ended. Create a new live.', 'LIVE_SESSION_ENDED');
    }
    const connections: ExchangePairingResponse['connections'] = [];
    for (const destination of found.destinations) {
      if (destination.status !== 'ready' || destination.encrypted_connection === null) continue;
      try {
        const connection = this.decrypt(destination.encrypted_connection);
        const provider = destination.provider;
        const streamUrl = connection.streamUrl;
        const streamKey = connection.streamKey;
        connections.push({ provider, streamUrl, streamKey });
      } catch {
        continue;
      }
    }
    if (connections.length === 0) {
      return failure(409, 'No destination is ready to stream to. Create a new live.', 'LIVE_DESTINATION_NOT_READY');
    }
    const nowIso = this.now().toISOString();
    const claimed = await store.claimPairing(found.session.id, hash, nowIso);
    if (!claimed) return failure(401, 'Pairing code is invalid or expired.', 'LIVE_PAIRING_INVALID');
    if (found.session.status === 'created') {
      await store.updateSession(found.session.id, found.session.user_id, {
        status: 'live',
        started_at: nowIso,
      });
    }
    const sessionId = found.session.id;
    const title = found.session.title;
    return { ok: true, value: { success: true, sessionId, title, connections } };
  }

  async end(caller: LiveCaller, id: string): Promise<LiveOutcome<LiveSessionResponse>> {
    const store = this.deps.store;
    const found = await store.getSession(caller.userId, id);
    if (found === null || !scopeAllowsSession(caller, found.session)) {
      return failure(404, 'Live session not found.', 'LIVE_SESSION_NOT_FOUND');
    }
    if (found.session.status === 'ended') {
      return { ok: true, value: { success: true, session: sessionView(found) } };
    }
    let allEnded = true;
    for (const destination of found.destinations) {
      if (destination.status !== 'ready') continue;
      const ended = await this.endDestination(caller.userId, destination);
      if (!ended) allEnded = false;
    }
    if (allEnded) {
      await store.updateSession(id, caller.userId, {
        status: 'ended',
        ended_at: this.now().toISOString(),
        pairing_code_hash: null,
        pairing_expires_at: null,
        pairing_used_at: null,
      });
    }
    const reloaded = await store.getSession(caller.userId, id);
    if (reloaded === null) return failure(500, 'Failed to load the live session.', 'INTERNAL_ERROR');
    return { ok: true, value: { success: true, session: sessionView(reloaded) } };
  }

  private async endDestination(userId: string, destination: LiveDestinationRow): Promise<boolean> {
    const store = this.deps.store;
    try {
      if (destination.provider !== 'rumble' && destination.provider !== 'kick') {
        if (destination.external_id === null) {
          throw new Error(`The ${PROVIDER_LABEL[destination.provider]} live id is missing, so it cannot be ended here.`);
        }
        const accessToken = await this.deps.accessToken(userId, destination.provider, destination.provider_account_id);
        if (destination.provider === 'youtube') {
          await endYouTubeLive(accessToken, destination.external_id, this.deps.fetchFn);
        } else {
          await endFacebookLive(accessToken, destination.external_id, this.deps.fetchFn);
        }
      }
      await store.updateDestination(destination.id, userId, {
        status: 'ended',
        encrypted_connection: null,
        error: null,
        ended_at: this.now().toISOString(),
      });
      return true;
    } catch (error) {
      await store.updateDestination(destination.id, userId, { error: liveErrorMessage(error) });
      return false;
    }
  }

  async setRumbleKey(
    caller: LiveCaller,
    body: SetRumbleLiveKeyBody,
  ): Promise<LiveOutcome<SetRumbleLiveKeyResponse>> {
    const encrypted = this.encrypt({ streamUrl: body.streamUrl, streamKey: body.streamKey });
    const saved = await this.deps.store.setRumbleConnection(caller.userId, body.accountId, encrypted);
    if (!saved) {
      return failure(404, 'Rumble account not found. Connect the Rumble account first, then save its static stream key.', 'LIVE_ACCOUNT_NOT_FOUND');
    }
    const accountId = body.accountId;
    return { ok: true, value: { success: true, accountId, configured: true } };
  }
}
