import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return { ...actual, after: (callback: () => unknown) => { void Promise.resolve().then(() => callback()); } };
});
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn(async () => null) };
});
const posthogMock = vi.hoisted(() => ({
  capture: vi.fn(),
  captureAs: vi.fn(),
  captureException: vi.fn(),
  captureExceptionAs: vi.fn(),
}));
vi.mock('@/lib/posthog-server', () => ({ getPostHogServer: vi.fn(() => posthogMock) }));
vi.mock('@/lib/persona-identity-card-history', () => {
  class IdentityCardHistoryError extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
      this.name = 'IdentityCardHistoryError';
    }
  }
  return {
    IdentityCardHistoryError,
    listIdentityCardVersions: vi.fn(),
    rollbackIdentityCard: vi.fn(),
  };
});

import { GET as listVersions } from '../identity-card/versions/route';
import { POST as rollback } from '../identity-card/rollback/route';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit } from '@/lib/rate-limit';
import {
  IdentityCardHistoryError,
  listIdentityCardVersions,
  rollbackIdentityCard,
} from '@/lib/persona-identity-card-history';
import { FIXTURE_CARD } from '@/test/identity-card-fixtures';

const USER = 'user-1';
const PERSONA = '11111111-1111-4111-8111-111111111111';
const OTHER_PERSONA = '22222222-2222-4222-8222-222222222222';
const SERVICE_CLIENT = { kind: 'service' };

type Auth = { userId: string; isApiKey?: boolean; isOAuth?: boolean; personaIds?: string[] | null };

function signedIn(auth: Auth = { userId: USER, personaIds: null }) {
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth, error: null } as never);
}

function bodyOf(response: Response): Promise<Record<string, unknown>> {
  return response.json() as Promise<Record<string, unknown>>;
}

function versionsRequest(query = `?personaId=${PERSONA}`): Request {
  return new Request(`http://localhost/api/persona/identity-card/versions${query}`);
}

function rollbackRequest(body: unknown): Request {
  return new Request('http://localhost/api/persona/identity-card/rollback', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  signedIn();
  vi.mocked(applyRateLimit).mockResolvedValue(null);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(SERVICE_CLIENT as never);
  vi.mocked(listIdentityCardVersions).mockResolvedValue([
    { version: 3, card: FIXTURE_CARD, author: 'owner', restoredFrom: null, createdAt: '2026-12-20T10:00:00.000Z' },
    { version: 2, card: null, author: 'agent', restoredFrom: 1, createdAt: '2026-12-19T10:00:00.000Z' },
  ] as never);
  vi.mocked(rollbackIdentityCard).mockResolvedValue({
    card: FIXTURE_CARD,
    version: 4,
    restoredFrom: 2,
  } as never);
});

describe('GET /api/persona/identity-card/versions', () => {
  it('returns the version history newest first for the owner', async () => {
    const response = await listVersions(versionsRequest());
    expect(response.status).toBe(200);
    await expect(bodyOf(response)).resolves.toEqual({
      success: true,
      versions: [
        { version: 3, card: FIXTURE_CARD, author: 'owner', restoredFrom: null, createdAt: '2026-12-20T10:00:00.000Z' },
        { version: 2, card: null, author: 'agent', restoredFrom: 1, createdAt: '2026-12-19T10:00:00.000Z' },
      ],
    });
    expect(listIdentityCardVersions).toHaveBeenCalledWith(SERVICE_CLIENT, USER, PERSONA);
  });

  it('refuses API keys and OAuth callers before reading history', async () => {
    signedIn({ userId: USER, isApiKey: true, personaIds: null });
    const byKey = await listVersions(versionsRequest());
    expect(byKey.status).toBe(403);
    expect(await bodyOf(byKey)).toMatchObject({
      error: 'Only the owner can read the identity card history.',
      code: 'BROWSER_SESSION_REQUIRED',
    });

    signedIn({ userId: USER, isOAuth: true, personaIds: null });
    const byOAuth = await listVersions(versionsRequest());
    expect(byOAuth.status).toBe(403);
    expect(listIdentityCardVersions).not.toHaveBeenCalled();
  });

  it('rejects a missing, malformed or extra query parameter', async () => {
    for (const query of ['', '?personaId=ana', `?personaId=${PERSONA}&limit=2`]) {
      const response = await listVersions(versionsRequest(query));
      expect(response.status).toBe(400);
      expect(await bodyOf(response)).toMatchObject({ code: 'VALIDATION_FAILED', field: 'personaId' });
    }
    expect(listIdentityCardVersions).not.toHaveBeenCalled();
  });

  it('denies an out-of-scope persona and honours auth and rate limit answers', async () => {
    signedIn({ userId: USER, personaIds: [OTHER_PERSONA] });
    const denied = await listVersions(versionsRequest());
    expect(denied.status).toBe(403);
    expect(await bodyOf(denied)).toMatchObject({ code: 'PERSONA_SCOPE_DENIED', field: 'personaId' });

    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 }),
    } as never);
    const unauthenticated = await listVersions(versionsRequest());
    expect(unauthenticated.status).toBe(401);

    signedIn();
    vi.mocked(applyRateLimit).mockResolvedValue(
      NextResponse.json({ success: false, error: 'Too many requests.' }, { status: 429 }) as never,
    );
    const limited = await listVersions(versionsRequest());
    expect(limited.status).toBe(429);
    expect(listIdentityCardVersions).not.toHaveBeenCalled();
  });

  it('answers 404 when the persona does not exist', async () => {
    vi.mocked(listIdentityCardVersions).mockResolvedValue(null as never);
    const response = await listVersions(versionsRequest());
    expect(response.status).toBe(404);
    expect(await bodyOf(response)).toMatchObject({
      error: 'Persona not found.',
      code: 'PERSONA_NOT_FOUND',
      field: 'personaId',
    });
  });

  it('maps a history storage error to a fixed 500', async () => {
    vi.mocked(listIdentityCardVersions).mockRejectedValue(
      new IdentityCardHistoryError('storage', 'r2 secret detail'),
    );
    const response = await listVersions(versionsRequest());
    expect(response.status).toBe(500);
    const body = await bodyOf(response);
    expect(body).toMatchObject({ error: 'Failed to load the identity card history.', code: 'INTERNAL_ERROR' });
    expect(JSON.stringify(body)).not.toContain('secret');
  });

  it('rethrows an unexpected failure instead of masking it as a history error', async () => {
    vi.mocked(listIdentityCardVersions).mockRejectedValue(new Error('unexpected boom'));
    await expect(listVersions(versionsRequest())).rejects.toThrow('unexpected boom');
  });
});

describe('POST /api/persona/identity-card/rollback', () => {
  it('restores the target card as a new version', async () => {
    const response = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(response.status).toBe(200);
    await expect(bodyOf(response)).resolves.toEqual({
      success: true,
      identityCard: FIXTURE_CARD,
      version: 4,
      restoredFrom: 2,
    });
    expect(rollbackIdentityCard).toHaveBeenCalledWith(SERVICE_CLIENT, {
      userId: USER,
      personaId: PERSONA,
      version: 2,
    });
  });

  it('answers 200 with the restored card when the rollback history write failed best-effort', async () => {
    vi.mocked(rollbackIdentityCard).mockResolvedValue({ card: FIXTURE_CARD, version: 2, restoredFrom: 2 } as never);
    const response = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(response.status).toBe(200);
    await expect(bodyOf(response)).resolves.toEqual({
      success: true,
      identityCard: FIXTURE_CARD,
      version: 2,
      restoredFrom: 2,
    });
  });

  it('restores a cleared card as null', async () => {
    vi.mocked(rollbackIdentityCard).mockResolvedValue({ card: null, version: 5, restoredFrom: 3 } as never);
    const response = await rollback(rollbackRequest({ personaId: PERSONA, version: 3 }));
    expect(response.status).toBe(200);
    await expect(bodyOf(response)).resolves.toEqual({
      success: true,
      identityCard: null,
      version: 5,
      restoredFrom: 3,
    });
  });

  it('refuses API keys and OAuth callers with 403', async () => {
    signedIn({ userId: USER, isApiKey: true, personaIds: null });
    const byKey = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(byKey.status).toBe(403);
    expect(await bodyOf(byKey)).toMatchObject({
      error: 'Only the owner can roll back an identity card.',
      code: 'BROWSER_SESSION_REQUIRED',
    });

    signedIn({ userId: USER, isOAuth: true, personaIds: null });
    const byOAuth = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(byOAuth.status).toBe(403);
    expect(rollbackIdentityCard).not.toHaveBeenCalled();
  });

  it('rejects a non-positive version, a malformed personaId and an unknown field', async () => {
    for (const body of [
      { personaId: PERSONA, version: 0 },
      { personaId: PERSONA, version: -1 },
      { personaId: 'ana', version: 2 },
      { personaId: PERSONA },
      { personaId: PERSONA, version: 2, extra: true },
    ]) {
      const response = await rollback(rollbackRequest(body));
      expect(response.status).toBe(400);
      expect(await bodyOf(response)).toMatchObject({ code: 'VALIDATION_FAILED', field: 'body' });
    }
    expect(rollbackIdentityCard).not.toHaveBeenCalled();
  });

  it('denies an out-of-scope persona, invalid JSON and a rate-limited caller', async () => {
    signedIn({ userId: USER, personaIds: [] });
    const denied = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(denied.status).toBe(403);
    expect(await bodyOf(denied)).toMatchObject({ code: 'PERSONA_SCOPE_DENIED' });

    signedIn();
    const invalidJson = await rollback(rollbackRequest('{nope'));
    expect(invalidJson.status).toBe(400);
    expect(await bodyOf(invalidJson)).toMatchObject({ error: 'Request body must be valid JSON.', field: 'body' });

    vi.mocked(applyRateLimit).mockResolvedValue(
      NextResponse.json({ success: false, error: 'Too many requests.' }, { status: 429 }) as never,
    );
    const limited = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(limited.status).toBe(429);
    expect(rollbackIdentityCard).not.toHaveBeenCalled();
  });

  it('answers 404 with the version field when the target version is missing', async () => {
    vi.mocked(rollbackIdentityCard).mockRejectedValue(new IdentityCardHistoryError('not_found', 'no such version'));
    const response = await rollback(rollbackRequest({ personaId: PERSONA, version: 99 }));
    expect(response.status).toBe(404);
    expect(await bodyOf(response)).toMatchObject({
      error: 'This persona has no identity card version with that number.',
      code: 'VALIDATION_FAILED',
      field: 'version',
    });
  });

  it('maps an invalid stored card to a 400 naming the version field', async () => {
    vi.mocked(rollbackIdentityCard).mockRejectedValue(
      new IdentityCardHistoryError('invalid', 'version: stored card is invalid'),
    );
    const response = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(response.status).toBe(400);
    expect(await bodyOf(response)).toMatchObject({
      error: 'version: stored card is invalid',
      code: 'VALIDATION_FAILED',
      field: 'version',
    });
  });

  it('maps storage and unexpected failures to a fixed 500', async () => {
    vi.mocked(rollbackIdentityCard).mockRejectedValue(new IdentityCardHistoryError('storage', 'r2 secret detail'));
    const storage = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(storage.status).toBe(500);
    const storageBody = await bodyOf(storage);
    expect(storageBody).toMatchObject({ error: 'Failed to roll back the identity card.', code: 'INTERNAL_ERROR' });
    expect(JSON.stringify(storageBody)).not.toContain('secret');

    vi.mocked(rollbackIdentityCard).mockRejectedValue(new Error('unexpected boom'));
    const unexpected = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(unexpected.status).toBe(500);
    expect(await bodyOf(unexpected)).toMatchObject({ error: 'Failed to roll back the identity card.' });
  });
});
