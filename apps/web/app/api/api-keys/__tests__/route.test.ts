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
          approval_mode: 'yolo',
          created_at: '2026-09-18T10:00:00.000Z',
          last_used_at: null,
          revoked_at: null,
        },
        {
          id: 'key-2',
          name: 'Scoped Agent',
          key_prefix: 'pe_live_def67890...',
          persona_ids: ['11111111-1111-4111-8111-111111111111'],
          approval_mode: 'approval',
          created_at: '2026-09-18T10:00:00.000Z',
          last_used_at: null,
          revoked_at: null,
        },
      ];

      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === 'api_key_persona_permissions') {
            return { select: () => ({ in: async () => ({ data: [], error: null }) }) };
          }
          return {
            select: () => ({
              eq: () => ({
                order: async () => ({ data: mockKeys, error: null }),
              }),
            }),
          };
        }),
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
      expect(data.keys[0].approvalMode).toBe('yolo');
      expect(data.keys[1].personaIds).toEqual(['11111111-1111-4111-8111-111111111111']);
      expect(data.keys[1].approvalMode).toBe('approval');
    });
  });

  describe('POST /api/api-keys', () => {
    const PERSONA_A = '11111111-1111-4111-8111-111111111111';
    const PERSONA_B = '22222222-2222-4222-8222-222222222222';

    function mockSupabaseForCreate(ownedIds: string[]) {
      const permissionsInsert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn(async () => ({ data: null, error: null })),
        }),
      });
      const insert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn(async () => ({
            data: {
              id: 'key-new-id',
              name: 'My Custom Agent',
              key_prefix: 'pe_live_12345678...',
              persona_ids: ownedIds.length > 0 ? ownedIds : null,
              approval_mode: (insert.mock.calls[0]?.[0] as { approval_mode?: string } | undefined)?.approval_mode ?? 'approval',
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
          if (table === 'api_key_persona_permissions') {
            return {
              delete: vi.fn().mockReturnValue({
                eq: vi.fn(async () => ({ error: null })),
              }),
              insert: permissionsInsert,
            };
          }
          return { insert };
        }),
      };
      vi.mocked(createSupabaseServiceClient).mockReturnValue(mockSupabase as unknown as SupabaseClient);
      return { mockSupabase, insert, permissionsInsert };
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
          if (table === 'api_key_persona_permissions') {
            return {
              delete: () => ({ eq: async () => ({ error: null }) }),
              insert: vi.fn(),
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
        body: JSON.stringify({ name: 'My Custom Agent' }),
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

    it('writes persona permission rows for a legacy approval-mode key', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
      const { permissionsInsert } = mockSupabaseForCreate([PERSONA_A, PERSONA_B]);

      const request = new Request('http://localhost:3434/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Scoped Agent', personaIds: [PERSONA_A], approvalMode: 'approval' }),
      });

      const response = await POST(request);
      expect(response.status).toBe(201);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.personaPermissions).toEqual([
        { personaId: PERSONA_A, scopes: ['scripts:create', 'videos:upload', 'schedule'], requiresApproval: true },
      ]);
      expect(permissionsInsert).toHaveBeenCalledWith([
        { api_key_id: 'key-new-id', persona_id: PERSONA_A, scopes: ['scripts:create', 'videos:upload', 'schedule'], requires_approval: true },
      ]);
    });

    it('grants every owned persona when the legacy personaIds is null', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
      const { permissionsInsert } = mockSupabaseForCreate([PERSONA_A, PERSONA_B]);

      const request = new Request('http://localhost:3434/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Yolo Agent', approvalMode: 'yolo' }),
      });

      const response = await POST(request);
      expect(response.status).toBe(201);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(permissionsInsert).toHaveBeenCalledWith([
        { api_key_id: 'key-new-id', persona_id: PERSONA_A, scopes: ['scripts:create', 'videos:upload', 'approve', 'schedule', 'publish'], requires_approval: false },
        { api_key_id: 'key-new-id', persona_id: PERSONA_B, scopes: ['scripts:create', 'videos:upload', 'approve', 'schedule', 'publish'], requires_approval: false },
      ]);
    });

    it('creates an approval-mode key when approvalMode is approval', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
      const { insert } = mockSupabaseForCreate([]);

      const request = new Request('http://localhost:3434/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Approval Agent', approvalMode: 'approval' }),
      });

      const response = await POST(request);
      expect(response.status).toBe(201);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.approvalMode).toBe('approval');
      expect(insert).toHaveBeenCalledWith(
        expect.objectContaining({ approval_mode: 'approval' }),
      );
    });

    it('defaults the mode to approval when approvalMode is absent', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
      const { insert } = mockSupabaseForCreate([]);

      const request = new Request('http://localhost:3434/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Plain Agent' }),
      });

      const response = await POST(request);
      expect(response.status).toBe(201);
      expect(insert).toHaveBeenCalledWith(
        expect.objectContaining({ approval_mode: 'approval' }),
      );
    });

    it('rejects an unknown approvalMode', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
      mockSupabaseForCreate([]);

      const request = new Request('http://localhost:3434/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Weird Agent', approvalMode: 'sometimes' }),
      });

      const response = await POST(request);
      expect(response.status).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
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
    });

    it('rejects malformed personaIds', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
      mockSupabaseForCreate([]);

      for (const personaIds of [['not-a-uuid'], [''], []]) {
        const request = new Request('http://localhost:3434/api/api-keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Scoped Agent', personaIds }),
        });
        const response = await POST(request);
        expect(response.status).toBe(400);
      }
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

      const request = new Request('http://localhost:3434/api/api-keys/key-1', {
        method: 'DELETE',
      });

      const response = await DELETE(request, { params: Promise.resolve({ id: 'key-1' }) });
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.success).toBe(true);
    });
  });

  describe('POST /api/api-keys with personas grants', () => {
    const PERSONA_A = '11111111-1111-4111-8111-111111111111';
    const PERSONA_B = '22222222-2222-4222-8222-222222222222';
    let ipCounter = 0;

    function session() {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
    }

    function mockCreateGrants(options: {
      ownedIds?: string[];
      insertError?: unknown;
      deleteError?: unknown;
      personasError?: unknown;
    } = {}) {
      const ownedIds = options.ownedIds ?? [PERSONA_A, PERSONA_B];
      const permissionsInsert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn(async () => ({ data: null, error: null })),
        }),
      });
      const deleteEq = vi.fn(async () => ({ error: options.deleteError ?? null }));
      const insert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn(async () =>
            options.insertError !== undefined
              ? { data: null, error: options.insertError }
              : {
                data: {
                  id: 'key-new-id',
                  name: 'Dialog Key',
                  key_prefix: 'pe_live_12345678...',
                  persona_ids: ownedIds.length > 0 ? ownedIds : null,
                  approval_mode:
                      (insert.mock.calls[0]?.[0] as { approval_mode?: string } | undefined)?.approval_mode ?? 'approval',
                  created_at: '2026-09-18T10:00:00.000Z',
                },
                error: null,
              },
          ),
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
          if (table === 'api_key_persona_permissions') {
            return {
              delete: vi.fn().mockReturnValue({ eq: deleteEq }),
              insert: permissionsInsert,
            };
          }
          return { insert };
        }),
      };
      vi.mocked(createSupabaseServiceClient).mockReturnValue(mockSupabase as unknown as SupabaseClient);
      return { insert, permissionsInsert, deleteEq };
    }

    function post(body: unknown): Promise<Response> {
      ipCounter += 1;
      return POST(
        new Request('http://localhost:3434/api/api-keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.250.2.${ipCounter}` },
          body: JSON.stringify(body),
        }),
      );
    }

    it('creates a key from personas grants and normalizes scope order', async () => {
      session();
      const { insert, permissionsInsert } = mockCreateGrants();
      const response = await post({
        name: 'Dialog Key',
        personas: [{ personaId: PERSONA_A, scopes: ['publish', 'scripts:create'], requiresApproval: false }],
      });
      expect(response.status).toBe(201);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.personaIds).toEqual([PERSONA_A]);
      expect(data.personaPermissions).toEqual([{ personaId: PERSONA_A, scopes: ['scripts:create', 'publish'], requiresApproval: false }]);
      expect(data.approvalMode).toBe('yolo');
      expect(insert).toHaveBeenCalledWith(
        expect.objectContaining({ approval_mode: 'yolo', persona_ids: [PERSONA_A] }),
      );
      expect(permissionsInsert).toHaveBeenCalledWith([
        { api_key_id: 'key-new-id', persona_id: PERSONA_A, scopes: ['scripts:create', 'publish'], requires_approval: false },
      ]);
    });

    it('creates an approval-mode key when a publish grant requires approval', async () => {
      session();
      mockCreateGrants();
      const response = await post({
        name: 'Dialog Key',
        personas: [{ personaId: PERSONA_A, scopes: ['schedule', 'publish'], requiresApproval: true }],
      });
      expect(response.status).toBe(201);
      const data = await response.json();
      expect(data.approvalMode).toBe('approval');
      expect(data.personaPermissions).toEqual([{ personaId: PERSONA_A, scopes: ['schedule', 'publish'], requiresApproval: true }]);
    });

    it('rejects personas together with the legacy fields', async () => {
      session();
      mockCreateGrants();
      const response = await post({
        name: 'Dialog Key',
        personas: [{ personaId: PERSONA_A, scopes: ['schedule', 'publish'], requiresApproval: true }],
        personaIds: [PERSONA_A],
      });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('Send personas, or personaIds and approvalMode, not both.');
    });

    it('rejects a blank name with personas', async () => {
      session();
      mockCreateGrants();
      const response = await post({ name: '   ', personas: [{ personaId: PERSONA_A, scopes: ['schedule', 'publish'], requiresApproval: true }] });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('name is required.');
    });

    it('rejects an over-long name with personas', async () => {
      session();
      mockCreateGrants();
      const response = await post({ name: 'x'.repeat(65), personas: [{ personaId: PERSONA_A, scopes: ['schedule', 'publish'], requiresApproval: true }] });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('name is too long.');
    });

    it.each([
      ['a non-array personas value', 'nope', 'personas must be an array of persona grants.'],
      ['a null grant', [null], 'Each persona grant must be an object.'],
      ['a non-uuid persona id', [{ personaId: 'nope', scopes: [] }], 'personaId must be a persona id.'],
      ['a repeated persona id', [{ personaId: PERSONA_A, scopes: [], requiresApproval: true }, { personaId: PERSONA_A, scopes: [], requiresApproval: true }], 'personaId is repeated.'],
      ['a non-array scopes field', [{ personaId: PERSONA_A, scopes: 'publish' }], 'scopes must be an array.'],
      ['an unknown scope', [{ personaId: PERSONA_A, scopes: ['fly'], requiresApproval: true }], 'scopes contain an unknown permission.'],
    ])('rejects %s', async (_label, personas, error) => {
      session();
      mockCreateGrants();
      const response = await post({ name: 'Dialog Key', personas });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe(error);
    });

    it('rejects a persona the user does not own', async () => {
      session();
      mockCreateGrants({ ownedIds: [PERSONA_A] });
      const response = await post({
        name: 'Dialog Key',
        personas: [{ personaId: PERSONA_B, scopes: ['schedule'], requiresApproval: true }],
      });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('personaIds must reference only your own personas.');
    });

    it('answers 500 when the persona ownership check fails', async () => {
      session();
      mockCreateGrants({ personasError: { message: 'db down' } });
      const response = await post({
        name: 'Dialog Key',
        personas: [{ personaId: PERSONA_A, scopes: ['schedule', 'publish'], requiresApproval: true }],
      });
      expect(response.status).toBe(500);
      expect((await response.json()).error).toBe('Failed to verify personas.');
    });

    it('answers 500 when the key insert fails', async () => {
      session();
      mockCreateGrants({ insertError: { message: 'db down' } });
      const response = await post({
        name: 'Dialog Key',
        personas: [{ personaId: PERSONA_A, scopes: ['schedule', 'publish'], requiresApproval: true }],
      });
      expect(response.status).toBe(500);
      expect((await response.json()).error).toBe('Failed to create API key.');
    });

    it('answers 500 when saving the permission rows fails', async () => {
      session();
      mockCreateGrants({ deleteError: { message: 'db down' } });
      const response = await post({
        name: 'Dialog Key',
        personas: [{ personaId: PERSONA_A, scopes: ['schedule', 'publish'], requiresApproval: true }],
      });
      expect(response.status).toBe(500);
      expect((await response.json()).error).toBe('Failed to save API key permissions.');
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

    function mockLegacy(options: { ownedIds?: string[]; deleteError?: unknown; personasError?: unknown } = {}) {
      const ownedIds = options.ownedIds ?? [PERSONA_A, PERSONA_B];
      const permissionsInsert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({ single: vi.fn(async () => ({ data: null, error: null })) }),
      });
      const insert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn(async () => ({
            data: {
              id: 'key-new-id',
              name: 'Legacy Key',
              key_prefix: 'pe_live_12345678...',
              persona_ids: null,
              approval_mode: 'yolo',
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
          if (table === 'api_key_persona_permissions') {
            return {
              delete: vi.fn().mockReturnValue({ eq: vi.fn(async () => ({ error: options.deleteError ?? null })) }),
              insert: permissionsInsert,
            };
          }
          return { insert };
        }),
      };
      vi.mocked(createSupabaseServiceClient).mockReturnValue(mockSupabase as unknown as SupabaseClient);
      return { insert, permissionsInsert };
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
      expect(insert).not.toHaveBeenCalled();
    });

    it('rejects a non-object JSON body with 400', async () => {
      session();
      const { insert } = mockLegacy();
      const response = await postRaw(JSON.stringify(['Default API Key']));
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('Body must be a JSON object.');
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
      expect((await response.json()).error).toBe('name is too long.');
    });

    it('answers 500 when listing the owned personas fails', async () => {
      session();
      mockLegacy({ personasError: { message: 'db down' } });
      const response = await postRaw(JSON.stringify({ name: 'Yolo Agent', approvalMode: 'yolo' }));
      expect(response.status).toBe(500);
      expect((await response.json()).error).toBe('Failed to create API key.');
    });

    it('answers 500 when saving the legacy permission rows fails', async () => {
      session();
      mockLegacy({ deleteError: { message: 'db down' } });
      const response = await postRaw(
        JSON.stringify({ name: 'Scoped Agent', personaIds: [PERSONA_A], approvalMode: 'approval' }),
      );
      expect(response.status).toBe(500);
      expect((await response.json()).error).toBe('Failed to save API key permissions.');
    });
  });

  describe('GET /api/api-keys error branches', () => {
    it('answers 500 when the permissions query fails', async () => {
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-1', accessToken: 'token' },
        error: null,
      });
      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === 'api_key_persona_permissions') {
            return { select: () => ({ in: async () => ({ data: null, error: { message: 'db down' } }) }) };
          }
          return {
            select: () => ({
              eq: () => ({
                order: async () => ({
                  data: [{ id: 'key-1', name: 'Agent', key_prefix: 'pe_live_...', persona_ids: null, approval_mode: 'approval', created_at: '2026-09-18T10:00:00.000Z', last_used_at: null, revoked_at: null }],
                  error: null,
                }),
              }),
            }),
          };
        }),
      };
      vi.mocked(createSupabaseServiceClient).mockReturnValue(mockSupabase as unknown as SupabaseClient);
      const response = await GET(new Request('http://localhost:3434/api/api-keys'));
      expect(response.status).toBe(500);
      expect((await response.json()).error).toBe('Failed to list API keys.');
    });

    it('returns 429 after the apiKeyList profile limit is exhausted', async () => {
      vi.stubEnv('VERCEL', '1');
      const { RATE_LIMITS } = await import('@/lib/rate-limit');
      vi.mocked(requireSupabaseSession).mockResolvedValue({
        auth: { userId: 'user-rate-limit-get', accessToken: 'token' },
        error: null,
      });
      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === 'api_key_persona_permissions') {
            return { select: () => ({ in: async () => ({ data: [], error: null }) }) };
          }
          return {
            select: () => ({
              eq: () => ({ order: async () => ({ data: [], error: null }) }),
            }),
          };
        }),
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
        body: JSON.stringify({ name: 'failing key' }),
      }),
    );
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('create failed'),
      dbError,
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
      new Request('http://localhost:3434/api/api-keys/key-1', { method: 'DELETE' }),
      { params: Promise.resolve({ id: 'key-1' }) },
    );
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('revoke failed'),
      dbError,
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

    const response = await POST(request);
    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.success).toBe(false);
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
    const response = await DELETE(request, {
      params: Promise.resolve({ id: 'key-other' }),
    });
    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.success).toBe(false);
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
