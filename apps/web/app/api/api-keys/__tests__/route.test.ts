import type { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { GET, POST } from '../route';
import { DELETE } from '../[id]/route';

vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { logger } from '@/lib/logger';

describe('/api/api-keys endpoints', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('GET /api/api-keys', () => {
    it('returns 401 when not authenticated', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: null,
        error: new Response(JSON.stringify({ error: 'Auth required' }), { status: 401 }) as unknown as NextResponse,
      });

      const request = new Request('http://localhost:3434/api/api-keys');
      const response = await GET(request);
      expect(response.status).toBe(401);
    });

    it('returns list of user api keys', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });

      const mockKeys = [
        {
          id: 'key-1',
          name: 'OpenCode CLI',
          key_prefix: 'pe_live_abc12345...',
          persona_ids: null,
          created_at: '2026-09-18T10:00:00.000Z',
          last_used_at: null,
          revoked_at: null,
        },
        {
          id: 'key-2',
          name: 'Scoped Agent',
          key_prefix: 'pe_live_def67890...',
          persona_ids: ['11111111-1111-4111-8111-111111111111'],
          created_at: '2026-09-18T10:00:00.000Z',
          last_used_at: null,
          revoked_at: null,
        },
      ];

      const mockSupabase = {
        from: vi.fn(() => ({
          select: () => ({
            eq: () => ({
              order: async () => ({ data: mockKeys, error: null }),
            }),
          }),
        })),
      };
      vi.mocked(createSupabaseServiceClient).mockReturnValue(mockSupabase as unknown as SupabaseClient);

      const request = new Request('http://localhost:3434/api/api-keys');
      const response = await GET(request);
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.keys).toHaveLength(2);
      expect(data.keys[0].name).toBe('OpenCode CLI');
      expect(data.keys[0].personaIds).toBeNull();
      expect(data.keys[1].personaIds).toEqual(['11111111-1111-4111-8111-111111111111']);
    });
  });

  describe('POST /api/api-keys', () => {
    const PERSONA_A = '11111111-1111-4111-8111-111111111111';
    const PERSONA_B = '22222222-2222-4222-8222-222222222222';

    function mockSupabaseForCreate(ownedIds: string[]) {
      const insert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn(async () => ({
            data: {
              id: 'key-new-id',
              name: 'My Custom Agent',
              key_prefix: 'pe_live_12345678...',
              persona_ids: ownedIds.length > 0 ? ownedIds : null,
              created_at: '2026-09-18T10:00:00.000Z',
            },
            error: null,
          })),
        }),
      });
      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === 'personas') {
            return {
              select: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  in: vi.fn().mockResolvedValue({
                    data: ownedIds.map((id) => ({ id })),
                    error: null,
                  }),
                  then: (resolve: (value: { data: { id: string }[]; error: null }) => void) =>
                    resolve({ data: ownedIds.map((id) => ({ id })), error: null }),
                }),
              }),
            };
          }
          return { insert };
        }),
      };
      vi.mocked(createSupabaseServiceClient).mockReturnValue(mockSupabase as unknown as SupabaseClient);
      return { mockSupabase, insert };
    }

    it('creates a new API key and returns raw key once', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });

      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === 'personas') {
            return {
              select: () => ({
                eq: () => ({
                  then: (resolve: (value: { data: []; error: null }) => void) => resolve({ data: [], error: null }),
                }),
              }),
            };
          }
          return {
            insert: vi.fn().mockReturnValue({
              select: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: {
                    id: 'key-new-id',
                    name: 'My Custom Agent',
                    key_prefix: 'pe_live_12345678...',
                    persona_ids: null,
                    created_at: '2026-09-18T10:00:00.000Z',
                  },
                  error: null,
                }),
              }),
            }),
          };
        }),
      };
      vi.mocked(createSupabaseServiceClient).mockReturnValue(mockSupabase as unknown as SupabaseClient);

      const request = new Request('http://localhost:3434/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'My Custom Agent', personaIds: null }),
      });

      const response = await POST(request);
      expect(response.status).toBe(201);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.key).toMatch(/^pe_live_/);
      expect(data.id).toBe('key-new-id');
      expect(data.personaIds).toBeNull();
    });

    it('creates a scoped key limited to the chosen personas', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
      const { insert } = mockSupabaseForCreate([PERSONA_A, PERSONA_B]);

      const request = new Request('http://localhost:3434/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Scoped Agent', personaIds: [PERSONA_A, PERSONA_B] }),
      });

      const response = await POST(request);
      expect(response.status).toBe(201);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.personaIds).toEqual([PERSONA_A, PERSONA_B]);
      expect(insert).toHaveBeenCalledWith(
        expect.objectContaining({ persona_ids: [PERSONA_A, PERSONA_B] }),
      );
    });

    it('creates a key that stores the persona scope and no mode', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
      const { insert } = mockSupabaseForCreate([]);

      const request = new Request('http://localhost:3434/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Plain Agent', personaIds: null }),
      });

      const response = await POST(request);
      expect(response.status).toBe(201);
      expect(insert).toHaveBeenCalledWith(expect.objectContaining({ persona_ids: null }));
      expect(insert.mock.calls[0]?.[0]).not.toHaveProperty('approval_mode');
    });

    it('ignores an approvalMode a deployed client still sends', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
      const { insert } = mockSupabaseForCreate([]);

      const request = new Request('http://localhost:3434/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Old Client Agent', personaIds: null, approvalMode: 'sometimes' }),
      });

      const response = await POST(request);
      expect(response.status).toBe(201);
      expect(insert.mock.calls[0]?.[0]).not.toHaveProperty('approval_mode');
    });

    it('rejects personaIds from another user', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
      mockSupabaseForCreate([PERSONA_A]);

      const request = new Request('http://localhost:3434/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Scoped Agent', personaIds: [PERSONA_A, PERSONA_B] }),
      });

      const response = await POST(request);
      expect(response.status).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('personaIds must reference only your own personas.');
      expect(data.field).toBe('personaIds');
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('[POST /api/api-keys] 400 personaIds must reference only your own personas.'),
        expect.objectContaining({ route: 'POST /api/api-keys', field: 'personaIds' }),
      );
    });

    it('rejects malformed personaIds', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
      mockSupabaseForCreate([]);

      const cases: Array<[string[], string]> = [
        [['not-a-uuid'], 'personaIds must contain only valid persona IDs.'],
        [[''], 'personaIds must contain only valid persona IDs.'],
        [[], 'Select at least one persona or leave the key unrestricted.'],
      ];
      for (const [personaIds, expectedError] of cases) {
        const request = new Request('http://localhost:3434/api/api-keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Scoped Agent', personaIds }),
        });
        const response = await POST(request);
        expect(response.status).toBe(400);
        const data = await response.json();
        expect(data.error).toBe(expectedError);
        expect(data.field).toBe('personaIds');
      }
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('[POST /api/api-keys] 400 Select at least one persona or leave the key unrestricted.'),
        expect.objectContaining({ route: 'POST /api/api-keys', field: 'personaIds' }),
      );
    });
  });

  describe('DELETE /api/api-keys/[id]', () => {
    it('revokes an existing API key', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });

      const mockSupabase = {
        from: vi.fn().mockReturnValue({
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          }),
        }),
      };
      vi.mocked(createSupabaseServiceClient).mockReturnValue(mockSupabase as unknown as SupabaseClient);

      const request = new Request('http://localhost:3434/api/api-keys/11111111-1111-4111-8111-111111111111', {
        method: 'DELETE',
      });

      const response = await DELETE(request, { params: Promise.resolve({ id: '11111111-1111-4111-8111-111111111111' }) });
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.success).toBe(true);
    });

    it('rejects a non-UUID id with 400 before touching the database', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
      vi.mocked(createSupabaseServiceClient).mockClear();
      const response = await DELETE(new Request('http://localhost:3434/api/api-keys/not-a-uuid', { method: 'DELETE' }), {
        params: Promise.resolve({ id: 'not-a-uuid' }),
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ success: false, error: 'Invalid key ID.', field: 'id' });
      expect(vi.mocked(createSupabaseServiceClient)).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/api-keys legacy error branches', () => {
    const PERSONA_A = '11111111-1111-4111-8111-111111111111';
    const PERSONA_B = '22222222-2222-4222-8222-222222222222';
    let ipCounter = 100;

    function session() {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
    }

    function mockLegacy(options: { ownedIds?: string[]; personasError?: unknown } = {}) {
      const ownedIds = options.ownedIds ?? [PERSONA_A, PERSONA_B];
      const insert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn(async () => ({
            data: {
              id: 'key-new-id',
              name: 'Legacy Key',
              key_prefix: 'pe_live_12345678...',
              persona_ids: null,
              created_at: '2026-09-18T10:00:00.000Z',
            },
            error: null,
          })),
        }),
      });
      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === 'personas') {
            return {
              select: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  in: vi.fn().mockResolvedValue({
                    data: options.personasError !== undefined ? null : ownedIds.map((id) => ({ id })),
                    error: options.personasError ?? null,
                  }),
                  then: (resolve: (value: { data: { id: string }[] | null; error: unknown }) => void) =>
                    resolve({
                      data: options.personasError !== undefined ? null : ownedIds.map((id) => ({ id })),
                      error: options.personasError ?? null,
                    }),
                }),
              }),
            };
          }
          return { insert };
        }),
      };
      vi.mocked(createSupabaseServiceClient).mockReturnValue(mockSupabase as unknown as SupabaseClient);
      return { insert };
    }

    function postRaw(body: string): Promise<Response> {
      ipCounter += 1;
      return POST(
        new Request('http://localhost:3434/api/api-keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.250.2.${ipCounter}` },
          body,
        }),
      );
    }

    it('rejects a body that is not JSON with 400 and creates no key', async () => {
      session();
      const { insert } = mockLegacy();
      const response = await postRaw('not json');
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('Body must be valid JSON.');
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('[POST /api/api-keys] 400 Body must be valid JSON.'),
        expect.objectContaining({ route: 'POST /api/api-keys' }),
      );
      expect(insert).not.toHaveBeenCalled();
    });

    it('rejects a non-object JSON body with 400', async () => {
      session();
      const { insert } = mockLegacy();
      const response = await postRaw(JSON.stringify(['Default API Key']));
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('Body must be a JSON object.');
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('[POST /api/api-keys] 400 Body must be a JSON object.'),
        expect.objectContaining({ route: 'POST /api/api-keys' }),
      );
      expect(insert).not.toHaveBeenCalled();
    });

    it('rejects a non-string name with 400', async () => {
      session();
      const { insert } = mockLegacy();
      const response = await postRaw(JSON.stringify({ name: 42 }));
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('name must be text.');
      expect(insert).not.toHaveBeenCalled();
    });

    it('rejects an over-long legacy name', async () => {
      session();
      mockLegacy();
      const response = await postRaw(JSON.stringify({ name: 'x'.repeat(65) }));
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error).toBe('name is too long.');
      expect(body.field).toBe('name');
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('[POST /api/api-keys] 400 name is too long.'),
        expect.objectContaining({ route: 'POST /api/api-keys', field: 'name' }),
      );
    });

    it('answers 500 when the persona ownership check fails', async () => {
      session();
      const { insert } = mockLegacy({ personasError: { message: 'db down' } });
      const response = await postRaw(
        JSON.stringify({ name: 'Scoped Agent', personaIds: [PERSONA_A], approvalMode: 'approval' }),
      );
      expect(response.status).toBe(500);
      expect((await response.json()).error).toBe('Failed to verify personas.');
      expect(insert).not.toHaveBeenCalled();
    });

    it('rejects the removed personas payload with 400', async () => {
      session();
      const { insert } = mockLegacy();
      const response = await postRaw(
        JSON.stringify({ name: 'Scoped Agent', personas: [{ personaId: PERSONA_A, scopes: ['publish'], requiresApproval: false }] }),
      );
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('Send personaIds instead of personas.');
      expect(insert).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/api-keys error branches', () => {
    it('returns 429 after the apiKeyList profile limit is exhausted', async () => {
      vi.stubEnv('VERCEL', '1');
      const { RATE_LIMITS } = await import('@/lib/rate-limit');
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-rate-limit-get', accessToken: 'token' },
        error: null,
      });
      const mockSupabase = {
        from: vi.fn(() => ({
          select: () => ({
            eq: () => ({ order: async () => ({ data: [], error: null }) }),
          }),
        })),
      };
      vi.mocked(createSupabaseServiceClient).mockReturnValue(mockSupabase as unknown as SupabaseClient);
      const headers = { 'x-vercel-forwarded-for': '10.250.0.4' };
      for (let i = 0; i < RATE_LIMITS.apiKeyList.limit; i++) {
        const res = await GET(new Request('http://localhost:3434/api/api-keys', { headers }));
        expect(res.status).toBe(200);
      }
      const blocked = await GET(new Request('http://localhost:3434/api/api-keys', { headers }));
      expect(blocked.status).toBe(429);
      vi.unstubAllEnvs();
    });
  });
});

describe('/api/api-keys failure logging', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'user-1', accessToken: 'token' },
      error: null,
    });
  });

  it('logs when listing keys fails', async () => {
    const dbError = { message: 'db down', code: 'XX000' };
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: null, error: dbError }),
          }),
        }),
      }),
    } as unknown as SupabaseClient);

    const response = await GET(new Request('http://localhost:3434/api/api-keys'));
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('list failed'),
      dbError,
    );
    expect(await response.json()).toMatchObject({
      success: false,
      error: 'Failed to list API keys.',
      code: 'INTERNAL_ERROR',
    });
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[GET /api/api-keys] 500 Failed to list API keys.'),
      undefined,
      expect.objectContaining({ route: 'GET /api/api-keys', code: 'INTERNAL_ERROR' }),
    );
  });

  it('logs when creating a key fails', async () => {
    const dbError = { message: 'insert failed', code: '23505' };
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: vi.fn().mockReturnValue({
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: null, error: dbError }),
          }),
        }),
      }),
    } as unknown as SupabaseClient);

    const response = await POST(
      new Request('http://localhost:3434/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'failing key', personaIds: null }),
      }),
    );
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('create failed'),
      dbError,
    );
    expect(await response.json()).toMatchObject({
      success: false,
      error: 'Failed to create API key.',
      code: 'INTERNAL_ERROR',
    });
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[POST /api/api-keys] 500 Failed to create API key.'),
      undefined,
      expect.objectContaining({ route: 'POST /api/api-keys', code: 'INTERNAL_ERROR' }),
    );
  });

  it('logs when revoking a key fails', async () => {
    const dbError = { message: 'update failed', code: 'XX000' };
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: vi.fn().mockReturnValue({
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ error: dbError }),
          }),
        }),
      }),
    } as unknown as SupabaseClient);

    const response = await DELETE(
      new Request('http://localhost:3434/api/api-keys/11111111-1111-4111-8111-111111111111', { method: 'DELETE' }),
      { params: Promise.resolve({ id: '11111111-1111-4111-8111-111111111111' }) },
    );
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('revoke failed'),
      dbError,
    );
    expect(await response.json()).toMatchObject({
      success: false,
      error: 'Failed to revoke API key.',
      code: 'INTERNAL_ERROR',
    });
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[DELETE /api/api-keys/[id]] 500 Failed to revoke API key.'),
      undefined,
      expect.objectContaining({ route: 'DELETE /api/api-keys/[id]', code: 'INTERNAL_ERROR' }),
    );
  });
});

describe('API-key privilege escalation (H3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('POST rejects a persona-scoped API key trying to mint a new key', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: {
        userId: 'user-1',
        accessToken: 'pe_live_scoped',
        isApiKey: true,
        keyId: 'key-scoped',
        personaIds: ['11111111-1111-4111-8111-111111111111'],
      },
      error: null,
    });

    const request = new Request('http://localhost:3434/api/api-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Escalation attempt' }),
    });

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const response = await POST(request);
    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('API keys cannot manage API keys. Sign in to manage keys.');
    expect(warn).toHaveBeenCalledWith(
      '%s',
      expect.stringContaining('[POST /api/api-keys] 403 API keys cannot manage API keys. Sign in to manage keys.'),
      expect.objectContaining({ route: 'POST /api/api-keys' }),
    );
    warn.mockRestore();
  });

  it('GET rejects an API key caller with the manager sentence and route', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: {
        userId: 'user-1',
        accessToken: 'pe_live_scoped',
        isApiKey: true,
        keyId: 'key-scoped',
        personaIds: null,
      },
      error: null,
    });

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const response = await GET(new Request('http://localhost:3434/api/api-keys'));
    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.error).toBe('API keys cannot manage API keys. Sign in to manage keys.');
    expect(warn).toHaveBeenCalledWith(
      '%s',
      expect.stringContaining('[GET /api/api-keys] 403 API keys cannot manage API keys. Sign in to manage keys.'),
      expect.objectContaining({ route: 'GET /api/api-keys' }),
    );
    warn.mockRestore();
  });

  it('DELETE rejects a persona-scoped API key trying to revoke a sibling key', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: {
        userId: 'user-1',
        accessToken: 'pe_live_scoped',
        isApiKey: true,
        keyId: 'key-scoped',
        personaIds: ['11111111-1111-4111-8111-111111111111'],
      },
      error: null,
    });

    const request = new Request('http://localhost:3434/api/api-keys/key-other');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const response = await DELETE(request, {
      params: Promise.resolve({ id: 'key-other' }),
    });
    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('API keys cannot manage API keys. Sign in to manage keys.');
    expect(warn).toHaveBeenCalledWith(
      '%s',
      expect.stringContaining('[DELETE /api/api-keys/[id]] 403 API keys cannot manage API keys. Sign in to manage keys.'),
      expect.objectContaining({ route: 'DELETE /api/api-keys/[id]' }),
    );
    warn.mockRestore();
  });

  it('POST rejects an unrestricted API key — key management requires a full session', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: {
        userId: 'user-1',
        accessToken: 'pe_live_full',
        isApiKey: true,
        keyId: 'key-full',
        personaIds: null,
      },
      error: null,
    });

    const request = new Request('http://localhost:3434/api/api-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Via unrestricted key' }),
    });

    const response = await POST(request);
    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(vi.mocked(createSupabaseServiceClient)).not.toHaveBeenCalled();
  });

  it('DELETE rejects an unrestricted API key — key management requires a full session', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: {
        userId: 'user-1',
        accessToken: 'pe_live_full',
        isApiKey: true,
        keyId: 'key-full',
        personaIds: null,
      },
      error: null,
    });

    const request = new Request('http://localhost:3434/api/api-keys/key-other');
    const response = await DELETE(request, {
      params: Promise.resolve({ id: 'key-other' }),
    });
    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.success).toBe(false);
  });
});

describe('bearer callers cannot manage API keys (API key or MCP OAuth token)', () => {
  const apiKeyAuth = {
    auth: { userId: 'user-1', accessToken: 'pe_live_full', isApiKey: true, keyId: 'key-full', personaIds: null },
    error: null,
  };
  const oauthAuth = {
    auth: { userId: 'user-1', accessToken: 'header.payload.signature', isOAuth: true },
    error: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['an API key', apiKeyAuth],
    ['an OAuth token', oauthAuth],
  ])('GET rejects %s with 403 before listing keys', async (_label, session) => {
    vi.mocked(requireSupabaseSession).mockResolvedValue(session);
    const response = await GET(new Request('http://localhost:3434/api/api-keys'));
    expect(response.status).toBe(403);
    expect((await response.json()).success).toBe(false);
    expect(vi.mocked(createSupabaseServiceClient)).not.toHaveBeenCalled();
  });

  it('POST rejects an OAuth token with 403 before minting a key', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue(oauthAuth);
    const response = await POST(
      new Request('http://localhost:3434/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Via OAuth' }),
      }),
    );
    expect(response.status).toBe(403);
    expect(vi.mocked(createSupabaseServiceClient)).not.toHaveBeenCalled();
  });

  it('DELETE rejects an OAuth token with 403 before revoking a key', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue(oauthAuth);
    const response = await DELETE(new Request('http://localhost:3434/api/api-keys/key-other'), {
      params: Promise.resolve({ id: 'key-other' }),
    });
    expect(response.status).toBe(403);
    expect(vi.mocked(createSupabaseServiceClient)).not.toHaveBeenCalled();
  });
});

describe('POST /api/api-keys rate limiting', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.stubEnv('VERCEL', '1');
  });
  it('returns 429 after the apiKeyManage profile limit is exhausted', async () => {
    const { RATE_LIMITS } = await import('@/lib/rate-limit');
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: new Response(JSON.stringify({ error: 'Auth required' }), { status: 401 }) as unknown as NextResponse,
    });
    const headers = {
      'Content-Type': 'application/json',
      'x-vercel-forwarded-for': '10.250.0.3',
    };
    const url = 'http://localhost:3434/api/api-keys';
    for (let i = 0; i < RATE_LIMITS.apiKeyManage.limit; i++) {
      const res = await POST(new Request(url, { method: 'POST', headers, body: '{}' }));
      expect(res.status).toBe(401);
    }
    const blocked = await POST(new Request(url, { method: 'POST', headers, body: '{}' }));
    expect(blocked.status).toBe(429);
  });
});

describe('POST /api/api-keys persona scope and publish gate copy', () => {
  const PERSONA_A = '11111111-1111-4111-8111-111111111111';
  const PERSONA_B = '22222222-2222-4222-8222-222222222222';
  let userCounter = 0;

  function nextUser(): string {
    userCounter += 1;
    return `scope-user-${userCounter}`;
  }

  function session(): void {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: nextUser(), accessToken: 'token' },
      error: null,
    });
  }

  function createStore(options: { data?: Record<string, unknown> | null; error?: unknown; ownedIds?: string[]; personasError?: unknown } = {}) {
    const inserted = {
      id: 'key-new-id',
      name: 'Agent',
      key_prefix: 'pe_live_12345678...',
      persona_ids: null,
      created_at: '2026-09-18T10:00:00.000Z',
      ...options.data,
    };
    const insert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn(async () => ({ data: options.data === null ? null : inserted, error: options.error ?? null })),
      }),
    });
    const personaIn = vi.fn(async () => ({
      data: (options.ownedIds ?? []).map((id) => ({ id })),
      error: options.personasError ?? null,
    }));
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'personas') return { select: () => ({ eq: () => ({ in: personaIn }) }) };
        return { insert };
      }),
    };
    vi.mocked(createSupabaseServiceClient).mockReturnValue(supabase as unknown as SupabaseClient);
    return { insert, personaIn };
  }

  let ipCounter = 0;

  function create(body: unknown): Promise<Response> {
    ipCounter += 1;
    return POST(
      new Request('http://localhost:3434/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.251.0.${ipCounter}` },
        body: JSON.stringify(body),
      }),
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    session();
  });

  it('falls back to the default name when the name is blank', async () => {
    const { insert } = createStore();
    const response = await create({ name: '   ', personaIds: null });
    expect(response.status).toBe(201);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ name: 'Default API Key' }));
  });

  it('trims the name before saving', async () => {
    const { insert } = createStore();
    const response = await create({ name: '  Agent  ', personaIds: null });
    expect(response.status).toBe(201);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ name: 'Agent' }));
  });

  it('creates a key without storing a publishing mode', async () => {
    const { insert } = createStore();
    const response = await create({ name: 'Agent', personaIds: null });
    expect(response.status).toBe(201);
    expect(insert.mock.calls[0]?.[0]).not.toHaveProperty('approval_mode');
  });

  it('rejects a create body without personaIds instead of widening to every persona', async () => {
    const { insert } = createStore();
    const response = await create({ name: 'Agent' });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('personaIds is required; send null to reach every persona.');
    expect(insert).not.toHaveBeenCalled();
  });

  it('sends an unrestricted scope when personaIds is null', async () => {
    const { insert, personaIn } = createStore();
    const response = await create({ name: 'Agent', personaIds: null });
    expect(response.status).toBe(201);
    expect(personaIn).not.toHaveBeenCalled();
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ persona_ids: null }));
  });

  it('rejects duplicate personaIds that all belong to the user', async () => {
    const { insert } = createStore({ ownedIds: [PERSONA_A] });
    const response = await create({ name: 'Agent', personaIds: [PERSONA_A, PERSONA_A] });
    expect(response.status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
  });

  it('rejects a personaIds array holding a non-string', async () => {
    const { insert } = createStore({ ownedIds: [PERSONA_A] });
    const response = await create({ name: 'Agent', personaIds: [PERSONA_A, 5] });
    expect(response.status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
  });

  it('rejects a null name', async () => {
    const { insert } = createStore();
    const response = await create({ name: null });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('name must be text.');
    expect(insert).not.toHaveBeenCalled();
  });

  it('ignores unknown body fields', async () => {
    const { insert } = createStore();
    const response = await create({ name: 'Agent', personaIds: null, scopes: ['publish'] });
    expect(response.status).toBe(201);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ name: 'Agent' }));
  });

  it('answers 500 when the insert returns no row', async () => {
    createStore({ data: null });
    const response = await create({ name: 'Agent', personaIds: null });
    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe('Failed to create API key.');
  });

  it('returns an empty list when the user has no keys', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: vi.fn(() => ({ select: () => ({ eq: () => ({ order: async () => ({ data: [], error: null }) }) }) })),
    } as unknown as SupabaseClient);
    const response = await GET(new Request('http://localhost:3434/api/api-keys'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.keys).toEqual([]);
  });

  it('serializes a stored scope that is not an array as no persona', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            order: async () => ({ data: [{ id: 'key-1', name: 'Agent', key_prefix: 'pe_live_1...', persona_ids: 'oops', created_at: '2026-09-18T10:00:00.000Z', last_used_at: null, revoked_at: null }], error: null }),
          }),
        }),
      })),
    } as unknown as SupabaseClient);
    const response = await GET(new Request('http://localhost:3434/api/api-keys'));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    expect(data.keys).toHaveLength(1);
    expect(data.keys[0].personaIds).toEqual([]);
  });

  it('scopes the list query to the signed-in user', async () => {
    const eq = vi.fn(() => ({ order: async () => ({ data: [], error: null }) }));
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: vi.fn(() => ({ select: () => ({ eq }) })),
    } as unknown as SupabaseClient);
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'list-owner', accessToken: 'token' },
      error: null,
    });
    const response = await GET(new Request('http://localhost:3434/api/api-keys'));
    expect(response.status).toBe(200);
    expect(eq).toHaveBeenCalledWith('user_id', 'list-owner');
  });

  it('answers 500 when the persona ownership query fails before the insert', async () => {
    const { insert } = createStore({ ownedIds: [PERSONA_A], personasError: { message: 'db down' } });
    const response = await create({ name: 'Agent', personaIds: [PERSONA_A, PERSONA_B] });
    expect(response.status).toBe(500);
    expect(insert).not.toHaveBeenCalled();
  });
});
