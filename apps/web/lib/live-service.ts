import 'server-only';

import crypto from 'crypto';
import type {
  CreateLiveBody,
  ExchangePairingResponse,
  LiveProvider,
  LiveSessionResponse,
  PairingCodeResponse,
} from '@/lib/contracts/live';
import {
  LIVE_PROVIDER_LABEL,
  createOAuthProviderLive,
  endFacebookLive,
  endYouTubeLive,
  type CreatedProviderLive,
  type LiveConnection,
  type LiveFetch,
} from '@/lib/live-providers';
import { liveErrorMessage } from '@/lib/live-scrub';
import { sessionView } from '@/lib/live-session-view';
import type { LiveDestinationRow, LiveSessionRow, LiveSessionWithDestinations, LiveStore } from '@/lib/live-store';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { decryptJson, encryptJson, type TokenEncryptionContext } from '@/lib/token-crypto';
import type { YouTubeLiveCall } from '@/lib/youtube-user-limits';

const PAIRING_CODE_TTL_MS = 15 * 60_000;

function hasStoredConnection(destination: LiveDestinationRow): boolean {
  return destination.status === 'ready' && destination.encrypted_connection !== null;
}

export interface LiveCaller {
  userId: string;
}

type LiveFailureCode =
  | 'LIVE_SESSION_NOT_FOUND'
  | 'LIVE_ALREADY_ACTIVE'
  | 'LIVE_PAIRING_INVALID'
  | 'LIVE_SESSION_ENDED'
  | 'LIVE_DESTINATION_NOT_READY'
  | 'LIVE_ACCOUNT_NOT_FOUND'
  | 'PERSONA_NOT_FOUND'
  | 'BETA_ACCESS_REQUIRED'
  | 'INTERNAL_ERROR';

export type LiveOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; message: string; code: LiveFailureCode };

export interface LiveServiceDeps {
  store: LiveStore;
  accessToken: (userId: string, provider: LiveProvider, accountId: string) => Promise<string>;
  accessActive: (userId: string, now: Date) => Promise<boolean>;
  callYouTube: <T>(request: YouTubeLiveCall, run: () => Promise<T>, now: Date) => Promise<T>;
  fetchFn?: LiveFetch;
  now?: () => Date;
  encryptConnection?: (connection: LiveConnection, context: TokenEncryptionContext) => string;
  decryptConnection?: (encrypted: string, context: TokenEncryptionContext) => LiveConnection;
}

function failure<T>(status: number, message: string, code: LiveFailureCode): LiveOutcome<T> {
  return { ok: false, status, message, code };
}

function hashPairingCode(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}

function mintPairingCode(): string {
  return `pe-live-${crypto.randomBytes(24).toString('base64url')}`;
}

function defaultEncrypt(connection: LiveConnection, context: TokenEncryptionContext): string {
  return encryptJson({ streamUrl: connection.streamUrl, streamKey: connection.streamKey }, context);
}

function defaultDecrypt(encrypted: string, context: TokenEncryptionContext): LiveConnection {
  const parsed = decryptJson(encrypted, context);
  const streamUrl = parsed.streamUrl;
  const streamKey = parsed.streamKey;
  if (typeof streamUrl !== 'string' || streamUrl === '' || typeof streamKey !== 'string' || streamKey === '') {
    throw new Error('Stored live connection is unreadable.');
  }
  return { streamUrl, streamKey };
}

export class LiveService {
  private readonly deps: LiveServiceDeps;

  constructor(deps: LiveServiceDeps) {
    this.deps = deps;
  }

  private now(): Date {
    return this.deps.now === undefined ? new Date() : this.deps.now();
  }

  private encrypt(connection: LiveConnection, context: TokenEncryptionContext): string {
    return this.deps.encryptConnection === undefined
      ? defaultEncrypt(connection, context)
      : this.deps.encryptConnection(connection, context);
  }

  private decrypt(encrypted: string, context: TokenEncryptionContext): LiveConnection {
    return this.deps.decryptConnection === undefined
      ? defaultDecrypt(encrypted, context)
      : this.deps.decryptConnection(encrypted, context);
  }

  private async checkCreatePersona(
    caller: LiveCaller,
    personaId: string | null,
  ): Promise<LiveOutcome<LiveSessionResponse> | null> {
    const store = this.deps.store;
    if (personaId !== null && !(await store.personaExists(caller.userId, personaId))) {
      return failure(404, 'Persona not found.', 'PERSONA_NOT_FOUND');
    }
    return null;
  }

  async create(caller: LiveCaller, body: CreateLiveBody): Promise<LiveOutcome<LiveSessionResponse>> {
    const store = this.deps.store;
    const personaId = body.personaId === undefined ? null : body.personaId;
    const personaFailure = await this.checkCreatePersona(caller, personaId);
    if (personaFailure !== null) return personaFailure;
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
          `The ${LIVE_PROVIDER_LABEL[destination.provider]} account is not connected. Connect it first, then create the live again.`,
        );
      }
      created = await this.createOnProvider(userId, session, destination, categoryId);
      const patch = {
        external_id: created.externalId,
        external_stream_id: created.externalStreamId,
        status: 'ready' as const,
        encrypted_connection: this.encrypt(created.connection, {
          purpose: 'live-connection',
          userId,
          provider: destination.provider,
          accountId: destination.provider_account_id,
        }),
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
    const accessToken = await this.deps.accessToken(userId, destination.provider, destination.provider_account_id);
    const input = {
      accessToken,
      accountId: destination.provider_account_id,
      title: session.title,
      description: session.description,
      now: this.now(),
      fetchFn: this.deps.fetchFn,
    };
    const create = () => createOAuthProviderLive(destination.provider, input, categoryId);
    if (destination.provider !== 'youtube') return create();
    return this.deps.callYouTube(
      { call: 'liveCreate', userId, target: destination.provider_account_id },
      create,
      input.now,
    );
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
    if (found === null) {
      return failure(404, 'Live session not found.', 'LIVE_SESSION_NOT_FOUND');
    }
    return { ok: true, value: { success: true, session: sessionView(found) } };
  }

  private async streamableDestinations(
    found: LiveSessionWithDestinations,
  ): Promise<LiveOutcome<LiveDestinationRow[]>> {
    const userId = found.session.user_id;
    if (!(await this.deps.accessActive(userId, this.now()))) {
      return failure(402, errorMessage(ERROR_CODES.BETA_ACCESS_REQUIRED), 'BETA_ACCESS_REQUIRED');
    }
    const streamable: LiveDestinationRow[] = [];
    for (const destination of found.destinations.filter((item) => hasStoredConnection(item))) {
      const { provider, provider_account_id: accountId } = destination;
      if (await this.deps.store.accountExists(userId, provider, accountId)) streamable.push(destination);
    }
    if (streamable.length === 0) {
      return failure(409, 'No destination is ready to stream to. Create a new live.', 'LIVE_DESTINATION_NOT_READY');
    }
    return { ok: true, value: streamable };
  }

  async mintPairing(caller: LiveCaller, id: string): Promise<LiveOutcome<PairingCodeResponse>> {
    const found = await this.deps.store.getSession(caller.userId, id);
    if (found === null) {
      return failure(404, 'Live session not found.', 'LIVE_SESSION_NOT_FOUND');
    }
    if (found.session.status !== 'created' && found.session.status !== 'live') {
      return failure(409, 'This live session has ended. Create a new live to get a pairing code.', 'LIVE_SESSION_ENDED');
    }
    const streamable = await this.streamableDestinations(found);
    if (!streamable.ok) return streamable;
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
    const streamable = await this.streamableDestinations(found);
    if (!streamable.ok) return streamable;
    const connections: ExchangePairingResponse['connections'] = [];
    for (const destination of streamable.value) {
      if (destination.status !== 'ready' || destination.encrypted_connection === null) continue;
      try {
        const connection = this.decrypt(destination.encrypted_connection, {
          purpose: 'live-connection',
          userId: found.session.user_id,
          provider: destination.provider,
          accountId: destination.provider_account_id,
        });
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

  async endForAccount(caller: LiveCaller, provider: LiveProvider, accountId: string): Promise<void> {
    const { store } = this.deps;
    for (const destination of await store.openDestinationsOfAccount(caller.userId, provider, accountId)) {
      await store.updateSession(destination.session_id, caller.userId, {
        pairing_code_hash: null,
        pairing_expires_at: null,
        pairing_used_at: null,
      });
      const label = LIVE_PROVIDER_LABEL[provider];
      if (destination.status === 'pending') {
        await store.updateDestination(destination.id, caller.userId, {
          status: 'failed',
          encrypted_connection: null,
          error: `The ${label} account was disconnected before its live started.`,
        });
      } else if (!(await this.endDestination(caller.userId, destination))) {
        await store.updateDestination(destination.id, caller.userId, {
          status: 'failed',
          encrypted_connection: null,
          error: `The ${label} account was disconnected and its live could not be ended here. End it on ${label}.`,
        });
      }
      await this.closeSessionWithoutDestinations(caller.userId, destination.session_id);
    }
  }

  private async closeSessionWithoutDestinations(userId: string, sessionId: string): Promise<void> {
    const found = await this.deps.store.getSession(userId, sessionId);
    if (found === null || (found.session.status !== 'created' && found.session.status !== 'live')) return;
    if (found.destinations.some((item) => item.status === 'ready' || item.status === 'pending')) return;
    await this.deps.store.updateSession(sessionId, userId, { status: 'ended', ended_at: this.now().toISOString() });
  }

  async end(caller: LiveCaller, id: string): Promise<LiveOutcome<LiveSessionResponse>> {
    const store = this.deps.store;
    const found = await store.getSession(caller.userId, id);
    if (found === null) {
      return failure(404, 'Live session not found.', 'LIVE_SESSION_NOT_FOUND');
    }
    if (found.session.status === 'ended') {
      return { ok: true, value: { success: true, session: sessionView(found) } };
    }
    await store.updateSession(id, caller.userId, {
      pairing_code_hash: null,
      pairing_expires_at: null,
      pairing_used_at: null,
    });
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
      });
    }
    const reloaded = await store.getSession(caller.userId, id);
    if (reloaded === null) return failure(500, 'Failed to load the live session.', 'INTERNAL_ERROR');
    return { ok: true, value: { success: true, session: sessionView(reloaded) } };
  }

  private async endDestination(userId: string, destination: LiveDestinationRow): Promise<boolean> {
    const store = this.deps.store;
    try {
      if (destination.provider !== 'kick') {
        const externalId = destination.external_id;
        if (externalId === null) {
          throw new Error(`The ${LIVE_PROVIDER_LABEL[destination.provider]} live id is missing, so it cannot be ended here.`);
        }
        const accessToken = await this.deps.accessToken(userId, destination.provider, destination.provider_account_id);
        if (destination.provider === 'youtube') {
          await this.deps.callYouTube(
            { call: 'liveEnd', userId, target: externalId },
            () => endYouTubeLive(accessToken, externalId, this.deps.fetchFn),
            this.now(),
          );
        } else {
          await endFacebookLive(accessToken, externalId, this.deps.fetchFn);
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

}
