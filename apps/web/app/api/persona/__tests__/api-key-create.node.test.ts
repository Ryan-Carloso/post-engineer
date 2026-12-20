import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/storage/r2-objects', async () => (await import('@/test/r2-objects-mock')).r2ObjectsMock());
vi.mock('@/lib/persona-photo-upload', async () => (await import('@/test/persona-photo-upload-mock')).personaPhotoUploadMock());
import { PHOTO_UPLOAD_ID } from '@/test/persona-photo-upload-mock';

vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn(async () => null) };
});

import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { POST } from '../route';

const USER_ID = 'user-1';
const ALLOWED_ID = '11111111-1111-4111-8111-111111111111';

interface Calls {
  rpc: Array<{ fn: string; args: unknown }>;
  deletedPersonas: string[];
  removedPaths: string[][];
  rolledBackTables: string[];
}

function mockDatabase(
  rpcErrors: { code: string } | { grant?: { code: string } | null; pipeline?: { code: string } | null } | null = null,
  deleteError: { code: string } | null = null,
): Calls {
  const calls: Calls = { rpc: [], deletedPersonas: [], removedPaths: [], rolledBackTables: [] };
  let createdId = '';
  const grantError = rpcErrors !== null && 'grant' in rpcErrors ? rpcErrors.grant ?? null : rpcErrors;
  const pipelineError = rpcErrors !== null && 'pipeline' in rpcErrors ? rpcErrors.pipeline ?? null : null;
  const client = {
    rpc: vi.fn(async (fn: string, args: unknown) => {
      calls.rpc.push({ fn, args });
      const error = fn === 'save_persona_pipeline' ? pipelineError : grantError;
      return { data: null, error };
    }),
    storage: {
      from: () => ({
        upload: async () => ({ data: {}, error: null }),
        remove: async (paths: string[]) => {
          calls.removedPaths.push(paths);
          return { error: null };
        },
      }),
    },
    from: (table: string) => {
      if (table === 'social_accounts') {
        return { select: () => ({ eq: async () => ({ data: [{ provider: 'youtube', provider_account_id: 'acct-1' }], error: null }) }) };
      }
      if (table === 'persona_default_accounts') {
        return { delete: () => ({ eq: async () => ({ error: null }) }), insert: () => ({ error: null }) };
      }
      if (table === 'schedules' || table === 'scheduled_posts' || table === 'post_metrics') {
        const builder: Record<string, unknown> = {
          select: vi.fn(() => builder),
          delete: vi.fn(() => {
            calls.rolledBackTables.push(table);
            return builder;
          }),
          in: vi.fn(() => builder),
          eq: vi.fn(() => builder),
          then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }),
        };
        return builder;
      }
      return {
        insert: (values: { id: string }) => {
          createdId = values.id;
          return { select: () => ({ single: async () => ({ data: { id: values.id }, error: null }) }) };
        },
        select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: createdId }, error: null }) }) }) }),
        delete: () => ({
          eq: (_column: string, id: string) => ({
            eq: async () => {
              calls.deletedPersonas.push(id);
              return { error: deleteError };
            },
          }),
        }),
      };
    },
  };
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
  return calls;
}

function signIn(auth: { isApiKey?: boolean; isOAuth?: boolean; keyId?: string; personaIds?: string[] | null }): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token', ...auth },
    error: null,
  });
}

function createRequest(withPhoto = false): Request {
  const form = new FormData();
  form.set('name', 'Projeto Europa');
  form.set('isRealPerson', 'false');
  form.set('publishingAccounts', JSON.stringify({ youtube: ['acct-1'] }));
  if (withPhoto) form.set('photoUploadId', PHOTO_UPLOAD_ID);
  return new Request('http://localhost/api/persona', { method: 'POST', body: form });
}

describe('POST /api/persona with an API key', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['a persona-scoped key', [ALLOWED_ID]],
    ['a key with no persona yet', []],
    ['an unrestricted key', null],
  ])('creates the persona and grants it to %s', async (_label, personaIds) => {
    const calls = mockDatabase();
    signIn({ isApiKey: true, keyId: 'key-1', personaIds });

    const response = await POST(createRequest());
    const body = (await response.json()) as { personaId?: string };

    expect(response.status).toBe(200);
    expect(calls.rpc.map((call) => call.fn)).toEqual(['save_persona_pipeline', 'grant_created_persona_to_api_key']);
    expect(calls.rpc[1]?.args).toEqual({ p_user_id: USER_ID, p_api_key_id: 'key-1', p_persona_id: body.personaId });
    expect(calls.deletedPersonas).toEqual([]);
  });

  it.each([
    ['a browser session', {}],
    ['an OAuth caller', { isOAuth: true }],
  ])('grants nothing for %s', async (_label, auth) => {
    const calls = mockDatabase();
    signIn(auth);

    const response = await POST(createRequest());

    expect(response.status).toBe(200);
    expect(calls.rpc.map((call) => call.fn)).toEqual(['save_persona_pipeline']);
  });

  it('removes the persona and its photo when the grant fails', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    const calls = mockDatabase({ code: '57014' });
    signIn({ isApiKey: true, keyId: 'key-1', personaIds: [ALLOWED_ID] });

    const response = await POST(createRequest(true));
    const body = (await response.json()) as { success: boolean; error?: string; code?: string };

    expect(response.status).toBe(500);
    expect(body.success).toBe(false);
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(body.error).toBe('Failed to give the API key access to the new persona.');
    expect(calls.deletedPersonas).toHaveLength(1);
    expect(calls.rolledBackTables).toEqual(['post_metrics', 'schedules']);
    expect(calls.removedPaths.filter((paths) => paths.some((path) => path.endsWith('/photo.png')))).toHaveLength(1);
    expect(errorSpy).toHaveBeenCalledWith(
      '[api/persona] key grant failed; rolling back creation',
      { code: '57014' },
      { keyId: 'key-1', personaId: calls.deletedPersonas[0] },
    );
  });

  it('logs a failed removal and still removes the photo when the grant fails', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    const calls = mockDatabase({ code: '57014' }, { code: '08006' });
    signIn({ isApiKey: true, keyId: 'key-1', personaIds: [ALLOWED_ID] });

    const response = await POST(createRequest(true));

    expect(response.status).toBe(500);
    expect(calls.rolledBackTables).toEqual(['post_metrics', 'schedules']);
    expect(calls.removedPaths.filter((paths) => paths.some((path) => path.endsWith('/photo.png')))).toHaveLength(1);
    expect(errorSpy).toHaveBeenCalledWith(
      '[api/persona] creation rollback failed after key grant',
      { code: '08006' },
      { personaId: calls.deletedPersonas[0] },
    );
  });

  it('removes the persona when the key has no id to grant', async () => {
    const calls = mockDatabase();
    signIn({ isApiKey: true, personaIds: [ALLOWED_ID] });

    const response = await POST(createRequest());

    expect(response.status).toBe(500);
    expect(calls.rpc.map((call) => call.fn)).toEqual(['save_persona_pipeline']);
    expect(calls.deletedPersonas).toHaveLength(1);
    expect(calls.rolledBackTables).toEqual(['post_metrics', 'schedules']);
  });
});
