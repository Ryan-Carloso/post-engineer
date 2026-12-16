import type { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE, PATCH } from '../[id]/route';

vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { logger } from '@/lib/logger';

const KEY_ID = '33333333-3333-4333-8333-333333333333';
const PERSONA_A = '11111111-1111-4111-8111-111111111111';
const PERSONA_B = '22222222-2222-4222-8222-222222222222';

interface Fixture {
  existing: { id: string; revoked_at: string | null } | null;
  lookupError?: unknown;
  ownedPersonaIds?: string[];
  personaError?: unknown;
  updated?: Record<string, unknown> | null;
  updateError?: unknown;
}

function installSupabase(fixture: Fixture) {
  const update = vi.fn();
  const updateChain = {
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(async () => ({
      data: fixture.updated ?? null,
      error: fixture.updateError ?? null,
    })),
  };
  update.mockReturnValue(updateChain);
  const personaIn = vi.fn(async () => ({
    data: (fixture.ownedPersonaIds ?? []).map((id) => ({ id })),
    error: fixture.personaError ?? null,
  }));
  const supabase = {
    from: vi.fn((table: string) => {
      if (table === 'personas') {
        return {
          select: () => ({
            eq: () => ({
              in: personaIn,
              then: (resolve: (value: { data: { id: string }[]; error: unknown }) => void) =>
                resolve({ data: (fixture.ownedPersonaIds ?? []).map((id) => ({ id })), error: fixture.personaError ?? null }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: fixture.existing, error: fixture.lookupError ?? null }),
            }),
          }),
        }),
        update,
      };
    }),
  };
  vi.mocked(createSupabaseServiceClient).mockReturnValue(supabase as unknown as SupabaseClient);
  return { update, updateChain, personaIn };
}

let userCounter = 0;

function nextUserId(): string {
  userCounter += 1;
  return `user-${userCounter}`;
}

function sessionAuth() {
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: nextUserId(), accessToken: 'token' },
    error: null,
  });
}

function call(body: unknown, id = KEY_ID, raw = false): Promise<Response> {
  return PATCH(
    new Request(`http://localhost:3434/api/api-keys/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: raw ? (body as string) : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

function updatedRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: KEY_ID,
    name: 'Agent',
    key_prefix: 'pe_live_12345678...',
    persona_ids: null,
    created_at: '2026-09-18T10:00:00.000Z',
    last_used_at: null,
    revoked_at: null,
    ...overrides,
  };
}

describe('PATCH /api/api-keys/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionAuth();
  });

  it('renames the key and returns the new name', async () => {
    const { update } = installSupabase({
      existing: { id: KEY_ID, revoked_at: null },
      updated: updatedRow({ name: 'Renamed Agent' }),
    });
    const response = await call({ name: 'Renamed Agent' });
    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ name: 'Renamed Agent' });
    const data = await response.json();
    expect(data.success).toBe(true);
    expect(data.key.name).toBe('Renamed Agent');
  });

  it('rejects an over-long name and never updates', async () => {
    const { update } = installSupabase({
      existing: { id: KEY_ID, revoked_at: null },
      updated: updatedRow(),
    });
    const response = await call({ name: 'x'.repeat(65) });
    expect(response.status).toBe(400);
    expect(update).not.toHaveBeenCalled();
    const body = await response.json();
    expect(body.error).toBe('name is too long.');
    expect(body.field).toBe('name');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('[PATCH /api/api-keys/[id]] 400 name is too long.'),
      expect.objectContaining({ route: 'PATCH /api/api-keys/[id]', field: 'name' }),
    );
  });

  it('rejects a blank name and never updates', async () => {
    const { update } = installSupabase({
      existing: { id: KEY_ID, revoked_at: null },
      updated: updatedRow(),
    });
    const response = await call({ name: '   ' });
    expect(response.status).toBe(400);
    expect(update).not.toHaveBeenCalled();
    const body = await response.json();
    expect(body.error).toBe('name is required.');
    expect(body.field).toBe('name');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('[PATCH /api/api-keys/[id]] 400 name is required.'),
      expect.objectContaining({ route: 'PATCH /api/api-keys/[id]', field: 'name' }),
    );
  });

  it('changes the persona scope and returns the serialized key', async () => {
    const { update, updateChain } = installSupabase({
      existing: { id: KEY_ID, revoked_at: null },
      ownedPersonaIds: [PERSONA_A],
      updated: updatedRow({ persona_ids: [PERSONA_A] }),
    });
    const response = await call({ personaIds: [PERSONA_A] });
    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ persona_ids: [PERSONA_A] });
    expect(updateChain.is).toHaveBeenCalledWith('revoked_at', null);
    const data = await response.json();
    expect(data.success).toBe(true);
    expect(data.key).toEqual({
      id: KEY_ID,
      name: 'Agent',
      keyPrefix: 'pe_live_12345678...',
      personaIds: [PERSONA_A],
      createdAt: '2026-09-18T10:00:00.000Z',
      lastUsedAt: null,
      revokedAt: null,
    });
  });

  it('rejects the removed personas payload with 400 and never touches the database', async () => {
    const { update } = installSupabase({ existing: { id: KEY_ID, revoked_at: null } });
    const response = await call({ personas: [{ personaId: PERSONA_A, scopes: ['publish'], requiresApproval: false }] });
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBe('Send personaIds instead of personas.');
    expect(body.field).toBe('personaIds');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('[PATCH /api/api-keys/[id]] 400 Send personaIds instead of personas.'),
      expect.objectContaining({ route: 'PATCH /api/api-keys/[id]', field: 'personaIds' }),
    );
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('scopes the key to owned personas', async () => {
    const { update, personaIn } = installSupabase({
      existing: { id: KEY_ID, revoked_at: null },
      ownedPersonaIds: [PERSONA_A],
      updated: updatedRow({ persona_ids: [PERSONA_A] }),
    });
    const response = await call({ personaIds: [PERSONA_A] });
    expect(response.status).toBe(200);
    expect(personaIn).toHaveBeenCalledWith('id', [PERSONA_A]);
    expect(update).toHaveBeenCalledWith({ persona_ids: [PERSONA_A] });
    expect((await response.json()).key.personaIds).toEqual([PERSONA_A]);
  });

  it('widens the key to every persona when personaIds is null, without checking personas', async () => {
    const { update, personaIn } = installSupabase({
      existing: { id: KEY_ID, revoked_at: null },
      updated: updatedRow({ persona_ids: null }),
    });
    const response = await call({ personaIds: null });
    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ persona_ids: null });
    expect(personaIn).not.toHaveBeenCalled();
    expect((await response.json()).key.personaIds).toBeNull();
  });

  it('rejects personas that belong to another user with 400 and never updates', async () => {
    const { update } = installSupabase({
      existing: { id: KEY_ID, revoked_at: null },
      ownedPersonaIds: [PERSONA_A],
    });
    const response = await call({ personaIds: [PERSONA_A, PERSONA_B] });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('only your own personas');
    expect(update).not.toHaveBeenCalled();
  });

  it('answers 500 and logs when the persona ownership query fails', async () => {
    const personaError = { message: 'db down' };
    const { update } = installSupabase({
      existing: { id: KEY_ID, revoked_at: null },
      personaError,
    });
    const response = await call({ personaIds: [PERSONA_A] });
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('persona ownership'), personaError);
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-string name', { name: 42 }, 'name is required.', 'name'],
    ['a blank name', { name: '   ' }, 'name is required.', 'name'],
    ['a non-array personaIds', { personaIds: PERSONA_A }, 'personaIds must be an array of persona IDs.', 'personaIds'],
    ['malformed persona ids', { personaIds: ['not-a-uuid'] }, 'personaIds must contain only valid persona IDs.', 'personaIds'],
    ['an empty personaIds array', { personaIds: [] }, 'Select at least one persona or leave the key unrestricted.', 'personaIds'],
    ['duplicate persona ids', { personaIds: [PERSONA_A, PERSONA_A] }, 'personaIds must contain only valid persona IDs.', 'personaIds'],
    ['an empty object', {}, 'Send name and/or personaIds to change.', undefined],
    ['only an unknown field', { nickname: 'renamed' }, 'Send name and/or personaIds to change.', undefined],
    ['a JSON array body', [], 'Body must be a JSON object.', undefined],
    ['a JSON null body', null, 'Body must be a JSON object.', undefined],
  ])('rejects %s with 400 and never touches the database', async (_label, body, expectedError, expectedField) => {
    const { update } = installSupabase({ existing: { id: KEY_ID, revoked_at: null } });
    const response = await call(body);
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe(expectedError);
    expect(data.field).toBe(expectedField);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(`[PATCH /api/api-keys/[id]] 400 ${expectedError}`),
      expect.objectContaining({ route: 'PATCH /api/api-keys/[id]' }),
    );
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects a body that is not JSON with 400', async () => {
    installSupabase({ existing: { id: KEY_ID, revoked_at: null } });
    const response = await call('{nope', KEY_ID, true);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('Body must be valid JSON.');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('[PATCH /api/api-keys/[id]] 400 Body must be valid JSON.'),
      expect.objectContaining({ route: 'PATCH /api/api-keys/[id]' }),
    );
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it('rejects a key id that is not a UUID with 400', async () => {
    installSupabase({ existing: null });
    const response = await call({ name: 'Renamed Agent' }, 'key-1');
    expect(response.status).toBe(400);
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown or foreign key id', async () => {
    const { update } = installSupabase({ existing: null });
    const response = await call({ name: 'Renamed Agent' });
    expect(response.status).toBe(404);
    expect((await response.json()).error).toBe('API key not found.');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('[PATCH /api/api-keys/[id]] 404 API key not found.'),
      expect.objectContaining({ route: 'PATCH /api/api-keys/[id]' }),
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('answers 409 for a revoked key and never updates', async () => {
    const { update } = installSupabase({
      existing: { id: KEY_ID, revoked_at: '2026-09-19T10:00:00.000Z' },
    });
    const response = await call({ name: 'Renamed Agent' });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe('API key is revoked.');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('[PATCH /api/api-keys/[id]] 409 API key is revoked.'),
      expect.objectContaining({ route: 'PATCH /api/api-keys/[id]' }),
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('answers 409 when the key is revoked between the lookup and the update', async () => {
    installSupabase({ existing: { id: KEY_ID, revoked_at: null }, updated: null });
    const response = await call({ name: 'Renamed Agent' });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe('API key is revoked.');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('[PATCH /api/api-keys/[id]] 409 API key is revoked.'),
      expect.objectContaining({ route: 'PATCH /api/api-keys/[id]' }),
    );
  });

  it('answers 500 and logs the original error when the lookup fails', async () => {
    const lookupError = { message: 'boom' };
    installSupabase({ existing: null, lookupError });
    const response = await call({ name: 'Renamed Agent' });
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('update lookup failed'), lookupError);
    expect(await response.json()).toMatchObject({ success: false, error: 'Failed to update API key.', code: 'INTERNAL_ERROR' });
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[PATCH /api/api-keys/[id]] 500 Failed to update API key.'),
      undefined,
      expect.objectContaining({ route: 'PATCH /api/api-keys/[id]', code: 'INTERNAL_ERROR' }),
    );
  });

  it('answers 500 and logs the original error when the update fails', async () => {
    const updateError = { message: 'boom' };
    installSupabase({ existing: { id: KEY_ID, revoked_at: null }, updateError });
    const response = await call({ name: 'Renamed Agent' });
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('update failed'), updateError);
    expect(await response.json()).toMatchObject({ success: false, error: 'Failed to update API key.', code: 'INTERNAL_ERROR' });
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[PATCH /api/api-keys/[id]] 500 Failed to update API key.'),
      undefined,
      expect.objectContaining({ route: 'PATCH /api/api-keys/[id]', code: 'INTERNAL_ERROR' }),
    );
  });

  it('rejects an empty key id on delete with 400', async () => {
    installSupabase({ existing: null });
    const response = await DELETE(new Request('http://localhost:3434/api/api-keys/', { method: 'DELETE' }), {
      params: Promise.resolve({ id: '' }),
    });
    expect(response.status).toBe(400);
    expect((await response.json()).success).toBe(false);
  });

  it('answers 401 when not authenticated', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: new Response(JSON.stringify({ error: 'Auth required' }), { status: 401 }) as unknown as NextResponse,
    });
    const response = await call({ name: 'Renamed Agent' });
    expect(response.status).toBe(401);
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a persona-scoped API key',
      { userId: 'user-1', accessToken: 'pe_live_scoped', isApiKey: true, keyId: 'key-scoped', personaIds: [PERSONA_A] },
    ],
    [
      'an unrestricted API key',
      { userId: 'user-1', accessToken: 'pe_live_full', isApiKey: true, keyId: 'key-full', personaIds: null },
    ],
    ['an OAuth token', { userId: 'user-1', accessToken: 'header.payload.signature', isOAuth: true }],
  ])('rejects %s with 403 so a key can never widen its own scope', async (_label, auth) => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { ...auth, userId: nextUserId() }, error: null });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const response = await call({ personaIds: null });
    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('API keys cannot edit API keys. Sign in to edit keys.');
    expect(warn).toHaveBeenCalledWith(
      '%s',
      expect.stringContaining('[PATCH /api/api-keys/[id]] 403 API keys cannot edit API keys. Sign in to edit keys.'),
      expect.objectContaining({ route: 'PATCH /api/api-keys/[id]' }),
    );
    warn.mockRestore();
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });
  it('scopes the key to several personas and checks them all at once', async () => {
    const { update, personaIn } = installSupabase({
      existing: { id: KEY_ID, revoked_at: null },
      ownedPersonaIds: [PERSONA_A, PERSONA_B],
      updated: updatedRow({ persona_ids: [PERSONA_A, PERSONA_B] }),
    });
    const response = await call({ personaIds: [PERSONA_A, PERSONA_B] });
    expect(response.status).toBe(200);
    expect(personaIn).toHaveBeenCalledWith('id', [PERSONA_A, PERSONA_B]);
    expect(update).toHaveBeenCalledWith({ persona_ids: [PERSONA_A, PERSONA_B] });
  });

  it('trims the name before saving', async () => {
    const { update } = installSupabase({
      existing: { id: KEY_ID, revoked_at: null },
      updated: updatedRow({ name: 'Renamed Agent' }),
    });
    const response = await call({ name: '  Renamed Agent  ' });
    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ name: 'Renamed Agent' });
  });

  it('keeps the stored scope when only the name changes', async () => {
    const { update, personaIn } = installSupabase({
      existing: { id: KEY_ID, revoked_at: null },
      updated: updatedRow({ name: 'Only Name' }),
    });
    const response = await call({ name: 'Only Name' });
    expect(response.status).toBe(200);
    expect(personaIn).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({ name: 'Only Name' });
  });

  it('answers 409 and never checks personas when the key is revoked', async () => {
    const { update, personaIn } = installSupabase({
      existing: { id: KEY_ID, revoked_at: '2026-09-19T10:00:00.000Z' },
    });
    const response = await call({ personaIds: [PERSONA_A] });
    expect(response.status).toBe(409);
    expect(personaIn).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('answers 404 without checking personas when a scope change targets a missing key', async () => {
    const { update, personaIn } = installSupabase({ existing: null });
    const response = await call({ personaIds: [PERSONA_A] });
    expect(response.status).toBe(404);
    expect(personaIn).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects a personaIds array mixing a valid id and a blank string', async () => {
    const { update } = installSupabase({ existing: { id: KEY_ID, revoked_at: null } });
    const response = await call({ personaIds: [PERSONA_A, ''] });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('personaIds must contain only valid persona IDs.');
    expect(update).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/api-keys/[id] rate limiting', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns 429 after the apiKeyManage profile limit is exhausted for one user', async () => {
    vi.stubEnv('VERCEL', '1');
    const { RATE_LIMITS } = await import('@/lib/rate-limit');
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: nextUserId(), accessToken: 'token' },
      error: null,
    });
    const headers = { 'Content-Type': 'application/json', 'x-vercel-forwarded-for': '10.250.0.9' };
    const send = (): Promise<Response> =>
      PATCH(
        new Request(`http://localhost:3434/api/api-keys/${KEY_ID}`, { method: 'PATCH', headers, body: '{}' }),
        { params: Promise.resolve({ id: KEY_ID }) },
      );
    for (let i = 0; i < RATE_LIMITS.apiKeyManage.limit; i++) {
      expect((await send()).status).toBe(400);
    }
    expect((await send()).status).toBe(429);
  });
});

describe('PATCH /api/api-keys/[id] error bodies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionAuth();
  });

  it('rejects a non-object body naming the route in the log', async () => {
    const response = await call([1, 2]);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ success: false, error: 'Body must be a JSON object.' });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('[PATCH /api/api-keys/[id]] 400 Body must be a JSON object.'),
      expect.objectContaining({ route: 'PATCH /api/api-keys/[id]' }),
    );
  });

  it('rejects the removed personas payload on the personaIds field', async () => {
    const response = await call({ personas: [PERSONA_A] });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: 'Send personaIds instead of personas.',
      field: 'personaIds',
    });
  });

  it('rejects a non-array personaIds on the personaIds field', async () => {
    const response = await call({ personaIds: 'everyone' });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: 'personaIds must be an array of persona IDs.',
      field: 'personaIds',
    });
  });

  it('rejects a non-string name on the name field', async () => {
    const response = await call({ name: 42 });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ success: false, error: 'name is required.', field: 'name' });
  });

  it('rejects invalid JSON and a non-uuid id with their own sentences', async () => {
    const invalid = await call('{oops', KEY_ID, true);
    expect(invalid.status).toBe(400);
    await expect(invalid.json()).resolves.toMatchObject({ success: false, error: 'Body must be valid JSON.' });

    const badId = await call({ name: 'Renamed' }, 'not-a-uuid');
    expect(badId.status).toBe(400);
    await expect(badId.json()).resolves.toMatchObject({ success: false, error: 'Invalid key ID.' });
  });

  it('rejects an empty patch', async () => {
    const response = await call({});
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: 'Send name and/or personaIds to change.',
    });
  });

  it('rejects a 65 character name but accepts exactly 64', async () => {
    const { update } = installSupabase({
      existing: { id: KEY_ID, revoked_at: null },
      updated: updatedRow({ name: 'a'.repeat(64) }),
    });
    const tooLong = await call({ name: 'a'.repeat(65) });
    expect(tooLong.status).toBe(400);
    await expect(tooLong.json()).resolves.toMatchObject({ success: false, error: 'name is too long.', field: 'name' });
    expect(update).not.toHaveBeenCalled();

    const exact = await call({ name: 'a'.repeat(64) });
    expect(exact.status).toBe(200);
  });

  it('answers 500 with the internal code when the lookup fails', async () => {
    installSupabase({ existing: null, lookupError: { message: 'db down' } });
    const response = await call({ name: 'Renamed' });
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: 'Failed to update API key.',
      code: 'INTERNAL_ERROR',
    });
  });

  it('answers 404 for a missing key and 409 for a revoked one', async () => {
    installSupabase({ existing: null });
    const missing = await call({ name: 'Renamed' });
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toMatchObject({ success: false, error: 'API key not found.' });

    installSupabase({ existing: { id: KEY_ID, revoked_at: '2026-01-01T00:00:00.000Z' } });
    const revoked = await call({ name: 'Renamed' });
    expect(revoked.status).toBe(409);
    await expect(revoked.json()).resolves.toMatchObject({ success: false, error: 'API key is revoked.' });
  });

  it('answers 500 with the internal code when the update fails and 409 when it lands on a revoked key', async () => {
    installSupabase({ existing: { id: KEY_ID, revoked_at: null }, updateError: { message: 'boom' } });
    const failed = await call({ name: 'Renamed' });
    expect(failed.status).toBe(500);
    await expect(failed.json()).resolves.toMatchObject({
      success: false,
      error: 'Failed to update API key.',
      code: 'INTERNAL_ERROR',
    });

    installSupabase({ existing: { id: KEY_ID, revoked_at: null }, updated: null });
    const raced = await call({ name: 'Renamed' });
    expect(raced.status).toBe(409);
    await expect(raced.json()).resolves.toMatchObject({ success: false, error: 'API key is revoked.' });
  });

  it('rejects an API-key caller with the edit sentence', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: nextUserId(), accessToken: 'pe_live_scoped', isApiKey: true, keyId: 'k1', personaIds: [PERSONA_A] },
      error: null,
    });
    const response = await call({ personaIds: null });
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: 'API keys cannot edit API keys. Sign in to edit keys.',
    });
  });

  it('rejects an API-key caller on delete with the manage sentence', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: nextUserId(), accessToken: 'pe_live_scoped', isApiKey: true, keyId: 'k1', personaIds: [PERSONA_A] },
      error: null,
    });
    const response = await DELETE(new Request(`http://localhost:3434/api/api-keys/${KEY_ID}`, { method: 'DELETE' }), {
      params: Promise.resolve({ id: KEY_ID }),
    });
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: 'API keys cannot manage API keys. Sign in to manage keys.',
    });
  });

  it('answers 500 with the internal code when the revoke update fails', async () => {
    const supabase = {
      from: vi.fn().mockReturnValue({
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ error: { message: 'db down' } }),
          }),
        }),
      }),
    };
    vi.mocked(createSupabaseServiceClient).mockReturnValue(supabase as unknown as SupabaseClient);
    const response = await DELETE(new Request(`http://localhost:3434/api/api-keys/${KEY_ID}`, { method: 'DELETE' }), {
      params: Promise.resolve({ id: KEY_ID }),
    });
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: 'Failed to revoke API key.',
      code: 'INTERNAL_ERROR',
    });
  });

  it('rejects an empty key id on delete with its own sentence', async () => {
    const response = await DELETE(new Request('http://localhost:3434/api/api-keys/', { method: 'DELETE' }), {
      params: Promise.resolve({ id: '' }),
    });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ success: false, error: 'Invalid key ID.' });
  });
});
