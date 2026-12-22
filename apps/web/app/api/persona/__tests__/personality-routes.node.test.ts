import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return { ...actual, after: (callback: () => unknown) => { void Promise.resolve().then(() => callback()); } };
});
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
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
vi.mock('@/lib/persona-personality-store', () => {
  class PersonalityStoreError extends Error {
    constructor(
      readonly code: string,
      message: string,
      readonly currentVersion: number | null = null,
    ) {
      super(message);
      this.name = 'PersonalityStoreError';
    }
  }
  return {
    PersonalityStoreError,
    loadPersonaPersonality: vi.fn(),
    savePersonaPersonality: vi.fn(),
    loadPersonaPersonalityVersion: vi.fn(),
  };
});

import { GET, PUT } from '../personality/route';
import { POST as rollback } from '../personality/rollback/route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit } from '@/lib/rate-limit';
import {
  PersonalityStoreError,
  loadPersonaPersonality,
  loadPersonaPersonalityVersion,
  savePersonaPersonality,
} from '@/lib/persona-personality-store';

const USER = 'user-1';
const PERSONA = '11111111-1111-4111-8111-111111111111';
const OTHER_PERSONA = '22222222-2222-4222-8222-222222222222';
const WRITE = '33333333-3333-4333-8333-333333333333';
const SERVER_CLIENT = { kind: 'server' };
const SERVICE_CLIENT = { kind: 'service' };
const TONE_MD = '# Personality\n\n## Tone\n\ncalm\n';
const SUMMARY_MD = '# Personality\n\n## Summary\n\nA calm creator.\n';

type Auth = { userId: string; isApiKey?: boolean; isOAuth?: boolean; personaIds?: string[] | null };

function signedIn(auth: Auth = { userId: USER, personaIds: null }) {
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth, error: null } as never);
}

function bodyOf(response: Response): Promise<Record<string, unknown>> {
  return response.json() as Promise<Record<string, unknown>>;
}

function putRequest(body: unknown): Request {
  return new Request('http://localhost/api/persona/personality', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function rollbackRequest(body: unknown): Request {
  return new Request('http://localhost/api/persona/personality/rollback', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  signedIn();
  vi.mocked(applyRateLimit).mockResolvedValue(null);
  vi.mocked(createSupabaseServerClient).mockResolvedValue(SERVER_CLIENT as never);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(SERVICE_CLIENT as never);
  vi.mocked(loadPersonaPersonality).mockResolvedValue({
    name: 'Ana',
    markdown: TONE_MD,
    version: 3,
    updatedAt: '2026-12-20T10:00:00.000Z',
  } as never);
  vi.mocked(savePersonaPersonality).mockResolvedValue({
    markdown: TONE_MD,
    version: 4,
    updatedAt: '2026-12-21T10:00:00.000Z',
  } as never);
  vi.mocked(loadPersonaPersonalityVersion).mockResolvedValue({
    version: 2,
    author: 'owner',
    reason: null,
    evidencePostIds: null,
    restoredFrom: null,
    createdAt: '2026-12-19T10:00:00.000Z',
    markdown: SUMMARY_MD,
  } as never);
});

describe('GET /api/persona/personality', () => {
  it('returns the personality through the server client for a browser session', async () => {
    const response = await GET(new Request(`http://localhost/api/persona/personality?personaId=${PERSONA}`));
    expect(response.status).toBe(200);
    await expect(bodyOf(response)).resolves.toEqual({
      success: true,
      personalityMarkdown: TONE_MD,
      personalityUpdatedAt: '2026-12-20T10:00:00.000Z',
      version: 3,
    });
    expect(loadPersonaPersonality).toHaveBeenCalledWith(SERVER_CLIENT, USER, PERSONA);
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it('uses the service client for an API key scoped to the persona', async () => {
    signedIn({ userId: USER, isApiKey: true, personaIds: [PERSONA] });
    const response = await GET(new Request(`http://localhost/api/persona/personality?personaId=${PERSONA}`));
    expect(response.status).toBe(200);
    expect(loadPersonaPersonality).toHaveBeenCalledWith(SERVICE_CLIENT, USER, PERSONA);
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });

  it('rejects a missing personaId, a non-UUID personaId and an out-of-scope persona', async () => {
    const missing = await GET(new Request('http://localhost/api/persona/personality'));
    expect(missing.status).toBe(400);
    expect(await bodyOf(missing)).toMatchObject({ success: false, error: 'personaId is required.', field: 'personaId' });

    const malformed = await GET(new Request('http://localhost/api/persona/personality?personaId=ana'));
    expect(malformed.status).toBe(400);
    expect(await bodyOf(malformed)).toMatchObject({ error: 'personaId must be a UUID.', field: 'personaId' });

    signedIn({ userId: USER, isApiKey: true, personaIds: [OTHER_PERSONA] });
    const denied = await GET(new Request(`http://localhost/api/persona/personality?personaId=${PERSONA}`));
    expect(denied.status).toBe(403);
    expect(await bodyOf(denied)).toMatchObject({
      error: 'This API key cannot access this persona.',
      code: 'PERSONA_SCOPE_DENIED',
      field: 'personaId',
    });
    expect(loadPersonaPersonality).not.toHaveBeenCalled();
  });

  it('answers 404 when the persona does not exist', async () => {
    vi.mocked(loadPersonaPersonality).mockResolvedValue(null as never);
    const response = await GET(new Request(`http://localhost/api/persona/personality?personaId=${PERSONA}`));
    expect(response.status).toBe(404);
    expect(await bodyOf(response)).toMatchObject({ error: 'Persona not found.', code: 'PERSONA_NOT_FOUND', field: 'personaId' });
  });

  it('passes through the auth error and the rate limit answer', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 }),
    } as never);
    const unauthenticated = await GET(new Request(`http://localhost/api/persona/personality?personaId=${PERSONA}`));
    expect(unauthenticated.status).toBe(401);

    signedIn();
    vi.mocked(applyRateLimit).mockResolvedValue(
      NextResponse.json({ success: false, error: 'Too many requests.' }, { status: 429 }) as never,
    );
    const limited = await GET(new Request(`http://localhost/api/persona/personality?personaId=${PERSONA}`));
    expect(limited.status).toBe(429);
    expect(loadPersonaPersonality).not.toHaveBeenCalled();
  });

  it('maps store failures to 500 without leaking the store message', async () => {
    vi.mocked(loadPersonaPersonality).mockRejectedValue(new Error('r2 secret detail'));
    const response = await GET(new Request(`http://localhost/api/persona/personality?personaId=${PERSONA}`));
    expect(response.status).toBe(500);
    const body = await bodyOf(response);
    expect(body).toMatchObject({ error: 'Failed to load or save the persona personality.', code: 'INTERNAL_ERROR' });
    expect(JSON.stringify(body)).not.toContain('secret');
  });
});

describe('PUT /api/persona/personality', () => {
  it('saves as the owner and returns the new version', async () => {
    const response = await PUT(putRequest({ personaId: PERSONA, markdown: TONE_MD, reason: 'calmer', writeId: WRITE }));
    expect(response.status).toBe(200);
    await expect(bodyOf(response)).resolves.toEqual({
      success: true,
      personalityMarkdown: TONE_MD,
      personalityUpdatedAt: '2026-12-21T10:00:00.000Z',
      version: 4,
    });
    expect(savePersonaPersonality).toHaveBeenCalledWith({
      supabase: SERVER_CLIENT,
      userId: USER,
      personaId: PERSONA,
      markdown: TONE_MD,
      author: 'owner',
      reason: 'calmer',
      evidencePostIds: null,
      restoredFrom: null,
      writeId: WRITE,
      expectedVersion: undefined,
    });
    expect(loadPersonaPersonality).not.toHaveBeenCalled();
  });

  it('passes a matching expectedVersion to the store and saves', async () => {
    const response = await PUT(putRequest({ personaId: PERSONA, markdown: TONE_MD, writeId: WRITE, expectedVersion: 3 }));
    expect(response.status).toBe(200);
    expect(savePersonaPersonality).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 3, writeId: WRITE }));
  });

  it('answers 409 with the current version for a stale expectedVersion', async () => {
    vi.mocked(savePersonaPersonality).mockRejectedValue(new PersonalityStoreError('conflict', 'stale', 7));
    const response = await PUT(putRequest({ personaId: PERSONA, markdown: TONE_MD, writeId: WRITE, expectedVersion: 3 }));
    expect(response.status).toBe(409);
    expect(await bodyOf(response)).toMatchObject({ code: 'PERSONALITY_VERSION_CONFLICT', currentVersion: 7 });
    expect(savePersonaPersonality).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 3 }));
  });

  it('passes a null expectedVersion through so an existing version conflicts', async () => {
    vi.mocked(savePersonaPersonality).mockRejectedValue(new PersonalityStoreError('conflict', 'stale', 3));
    const response = await PUT(putRequest({ personaId: PERSONA, markdown: TONE_MD, writeId: WRITE, expectedVersion: null }));
    expect(response.status).toBe(409);
    expect(await bodyOf(response)).toMatchObject({ code: 'PERSONALITY_VERSION_CONFLICT', currentVersion: 3 });
    expect(savePersonaPersonality).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: null }));
  });

  it('rejects a non-positive or non-integer expectedVersion before saving', async () => {
    for (const expectedVersion of [0, -1, 1.5, '3']) {
      const response = await PUT(putRequest({ personaId: PERSONA, markdown: TONE_MD, writeId: WRITE, expectedVersion }));
      expect(response.status).toBe(400);
      expect(await bodyOf(response)).toMatchObject({ code: 'VALIDATION_FAILED', field: 'body' });
    }
    expect(savePersonaPersonality).not.toHaveBeenCalled();
  });

  it('saves a cleared personality with a null reason', async () => {
    vi.mocked(savePersonaPersonality).mockResolvedValue({
      markdown: '# Personality\n',
      version: 5,
      updatedAt: '2026-12-21T11:00:00.000Z',
    } as never);
    const response = await PUT(putRequest({ personaId: PERSONA, markdown: '', writeId: WRITE }));
    expect(response.status).toBe(200);
    expect(savePersonaPersonality).toHaveBeenCalledWith(expect.objectContaining({ markdown: '', reason: null }));
  });

  it('rejects a reason on a cleared personality', async () => {
    const response = await PUT(putRequest({ personaId: PERSONA, markdown: '  \n', reason: 'gone', writeId: WRITE }));
    expect(response.status).toBe(400);
    expect(await bodyOf(response)).toMatchObject({
      error: 'reason: a cleared personality takes no reason',
      code: 'VALIDATION_FAILED',
      field: 'reason',
    });
    expect(savePersonaPersonality).not.toHaveBeenCalled();
  });

  it('rejects invalid JSON, a missing writeId, an unknown field and bad markdown', async () => {
    const invalidJson = await PUT(putRequest('{nope'));
    expect(invalidJson.status).toBe(400);
    expect(await bodyOf(invalidJson)).toMatchObject({ error: 'Request body must be valid JSON.', field: 'body' });

    const missingWrite = await PUT(putRequest({ personaId: PERSONA, markdown: TONE_MD }));
    expect(missingWrite.status).toBe(400);
    expect(await bodyOf(missingWrite)).toMatchObject({ code: 'VALIDATION_FAILED', field: 'body' });

    const unknown = await PUT(putRequest({ personaId: PERSONA, markdown: TONE_MD, writeId: WRITE, extra: true }));
    expect(unknown.status).toBe(400);

    const badMarkdown = await PUT(putRequest({ personaId: PERSONA, markdown: '# Other\n\ntext\n', writeId: WRITE }));
    expect(badMarkdown.status).toBe(400);
    expect(await bodyOf(badMarkdown)).toMatchObject({ code: 'VALIDATION_FAILED', field: 'markdown' });
    expect(savePersonaPersonality).not.toHaveBeenCalled();
  });

  it('denies an out-of-scope persona and honours the rate limit before saving', async () => {
    signedIn({ userId: USER, isOAuth: true, personaIds: [] });
    const denied = await PUT(putRequest({ personaId: PERSONA, markdown: TONE_MD, writeId: WRITE }));
    expect(denied.status).toBe(403);
    expect(await bodyOf(denied)).toMatchObject({ code: 'PERSONA_SCOPE_DENIED' });

    signedIn();
    vi.mocked(applyRateLimit).mockResolvedValue(
      NextResponse.json({ success: false, error: 'Too many requests.' }, { status: 429 }) as never,
    );
    const limited = await PUT(putRequest({ personaId: PERSONA, markdown: TONE_MD, writeId: WRITE }));
    expect(limited.status).toBe(429);
    expect(savePersonaPersonality).not.toHaveBeenCalled();
  });

  it('lets a machine caller change style fields as the agent', async () => {
    signedIn({ userId: USER, isApiKey: true, personaIds: [PERSONA] });
    const response = await PUT(
      putRequest({ personaId: PERSONA, markdown: '# Personality\n\n## Tone\n\nbold\n', writeId: WRITE }),
    );
    expect(response.status).toBe(200);
    expect(loadPersonaPersonality).toHaveBeenCalledWith(SERVICE_CLIENT, USER, PERSONA);
    expect(savePersonaPersonality).toHaveBeenCalledWith(
      expect.objectContaining({ supabase: SERVICE_CLIENT, author: 'agent', reason: null }),
    );
  });

  it('refuses a machine caller core change with 409 and saves nothing', async () => {
    signedIn({ userId: USER, isApiKey: true, personaIds: [PERSONA] });
    const response = await PUT(putRequest({ personaId: PERSONA, markdown: SUMMARY_MD, writeId: WRITE }));
    expect(response.status).toBe(409);
    expect(await bodyOf(response)).toMatchObject({
      error: 'Core personality changes must be proposed with persona_personality_write (action: propose).',
      code: 'PERSONA_PERSONALITY_CORE_REQUIRES_PROPOSE',
      field: 'markdown',
    });
    expect(savePersonaPersonality).not.toHaveBeenCalled();
  });

  it('answers 404 for a machine caller when the persona is missing', async () => {
    signedIn({ userId: USER, isOAuth: true, personaIds: null });
    vi.mocked(loadPersonaPersonality).mockResolvedValue(null as never);
    const response = await PUT(putRequest({ personaId: PERSONA, markdown: TONE_MD, writeId: WRITE }));
    expect(response.status).toBe(404);
    expect(await bodyOf(response)).toMatchObject({ error: 'Persona not found.', code: 'PERSONA_NOT_FOUND' });
    expect(savePersonaPersonality).not.toHaveBeenCalled();
  });

  it('refuses a machine caller core change when the current markdown no longer parses', async () => {
    signedIn({ userId: USER, isApiKey: true, personaIds: [PERSONA] });
    vi.mocked(loadPersonaPersonality).mockResolvedValue({
      name: 'Ana',
      markdown: '# Broken\n\nlegacy text\n',
      version: 3,
      updatedAt: null,
    } as never);
    const response = await PUT(putRequest({ personaId: PERSONA, markdown: SUMMARY_MD, writeId: WRITE }));
    expect(response.status).toBe(409);
    expect(await bodyOf(response)).toMatchObject({
      error: 'Core personality changes must be proposed with persona_personality_write (action: propose).',
      code: 'PERSONA_PERSONALITY_CORE_REQUIRES_PROPOSE',
      field: 'markdown',
    });
    expect(savePersonaPersonality).not.toHaveBeenCalled();
  });

  it('maps a store conflict to 409 with the current version', async () => {
    vi.mocked(savePersonaPersonality).mockRejectedValue(new PersonalityStoreError('conflict', 'stale', 7));
    const response = await PUT(putRequest({ personaId: PERSONA, markdown: TONE_MD, writeId: WRITE }));
    expect(response.status).toBe(409);
    expect(await bodyOf(response)).toMatchObject({
      error: 'The personality changed since you read it. Reload it and try again.',
      code: 'PERSONALITY_VERSION_CONFLICT',
      currentVersion: 7,
    });
  });

  it('maps store invalid and not_found errors to 400 and 404', async () => {
    vi.mocked(savePersonaPersonality).mockRejectedValue(new PersonalityStoreError('invalid', 'markdown: too long'));
    const invalid = await PUT(putRequest({ personaId: PERSONA, markdown: TONE_MD, writeId: WRITE }));
    expect(invalid.status).toBe(400);
    expect(await bodyOf(invalid)).toMatchObject({ error: 'markdown: too long', field: 'markdown' });

    vi.mocked(savePersonaPersonality).mockRejectedValue(new PersonalityStoreError('not_found', 'gone'));
    const missing = await PUT(putRequest({ personaId: PERSONA, markdown: TONE_MD, writeId: WRITE }));
    expect(missing.status).toBe(404);
    expect(await bodyOf(missing)).toMatchObject({ error: 'Persona not found.', code: 'PERSONA_NOT_FOUND' });
  });
});

describe('POST /api/persona/personality/rollback', () => {
  it('restores the target version as a new owner version', async () => {
    vi.mocked(savePersonaPersonality).mockResolvedValue({
      markdown: SUMMARY_MD,
      version: 6,
      updatedAt: '2026-12-21T12:00:00.000Z',
    } as never);
    const response = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(response.status).toBe(200);
    await expect(bodyOf(response)).resolves.toEqual({
      success: true,
      personalityMarkdown: SUMMARY_MD,
      personalityUpdatedAt: '2026-12-21T12:00:00.000Z',
      version: 6,
      restoredFrom: 2,
    });
    expect(loadPersonaPersonalityVersion).toHaveBeenCalledWith(SERVICE_CLIENT, USER, PERSONA, 2);
    expect(savePersonaPersonality).toHaveBeenCalledWith({
      supabase: SERVICE_CLIENT,
      userId: USER,
      personaId: PERSONA,
      markdown: SUMMARY_MD,
      author: 'owner',
      reason: null,
      evidencePostIds: null,
      restoredFrom: 2,
      writeId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    });
  });

  it('refuses API keys and OAuth callers with 403', async () => {
    signedIn({ userId: USER, isApiKey: true, personaIds: null });
    const byKey = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(byKey.status).toBe(403);
    expect(await bodyOf(byKey)).toMatchObject({
      error: 'Only the owner can roll back a persona personality on the site.',
      code: 'BROWSER_SESSION_REQUIRED',
    });

    signedIn({ userId: USER, isOAuth: true, personaIds: null });
    const byOAuth = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(byOAuth.status).toBe(403);
    expect(loadPersonaPersonalityVersion).not.toHaveBeenCalled();
    expect(savePersonaPersonality).not.toHaveBeenCalled();
  });

  it('rejects a non-positive version, a missing personaId and an unknown field', async () => {
    for (const body of [
      { personaId: PERSONA, version: 0 },
      { personaId: PERSONA, version: 1.5 },
      { version: 2 },
      { personaId: PERSONA, version: 2, extra: true },
    ]) {
      const response = await rollback(rollbackRequest(body));
      expect(response.status).toBe(400);
      expect(await bodyOf(response)).toMatchObject({ code: 'VALIDATION_FAILED', field: 'body' });
    }
    expect(savePersonaPersonality).not.toHaveBeenCalled();
  });

  it('denies an out-of-scope persona, invalid JSON and a rate-limited caller', async () => {
    signedIn({ userId: USER, personaIds: [OTHER_PERSONA] });
    const denied = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(denied.status).toBe(403);
    expect(await bodyOf(denied)).toMatchObject({ code: 'PERSONA_SCOPE_DENIED' });

    signedIn();
    const invalidJson = await rollback(rollbackRequest('[1,'));
    expect(invalidJson.status).toBe(400);
    expect(await bodyOf(invalidJson)).toMatchObject({ error: 'Request body must be valid JSON.' });

    vi.mocked(applyRateLimit).mockResolvedValue(
      NextResponse.json({ success: false, error: 'Too many requests.' }, { status: 429 }) as never,
    );
    const limited = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(limited.status).toBe(429);
    expect(savePersonaPersonality).not.toHaveBeenCalled();
  });

  it('answers 404 with the version field when the target version is missing', async () => {
    vi.mocked(loadPersonaPersonalityVersion).mockRejectedValue(
      new PersonalityStoreError('version_not_found', 'no such version'),
    );
    const response = await rollback(rollbackRequest({ personaId: PERSONA, version: 99 }));
    expect(response.status).toBe(404);
    expect(await bodyOf(response)).toMatchObject({
      error: 'This persona has no personality version with that number.',
      code: 'PERSONA_PERSONALITY_VERSION_NOT_FOUND',
      field: 'version',
    });
    expect(savePersonaPersonality).not.toHaveBeenCalled();
  });

  it('maps an unexpected store failure to 500', async () => {
    vi.mocked(savePersonaPersonality).mockRejectedValue(new Error('r2 secret detail'));
    const response = await rollback(rollbackRequest({ personaId: PERSONA, version: 2 }));
    expect(response.status).toBe(500);
    const body = await bodyOf(response);
    expect(body).toMatchObject({ error: 'Failed to load or save the persona personality.', code: 'INTERNAL_ERROR' });
    expect(JSON.stringify(body)).not.toContain('secret');
  });
});
