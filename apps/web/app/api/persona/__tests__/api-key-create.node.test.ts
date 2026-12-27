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
import { POST } from '../route';

const USER_ID = 'user-1';

interface Calls {
  rpc: Array<{ fn: string; args: unknown }>;
  deletedPersonas: string[];
  removedPaths: string[][];
  rolledBackTables: string[];
}

function mockDatabase(): Calls {
  const calls: Calls = { rpc: [], deletedPersonas: [], removedPaths: [], rolledBackTables: [] };
  let createdId = '';
  const client = {
    rpc: vi.fn(async (fn: string, args: unknown) => {
      calls.rpc.push({ fn, args });
      return { data: null, error: null };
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
        return {
          select: () => ({ eq: async () => ({ data: [], error: null }) }),
          delete: () => ({ eq: async () => ({ error: null }) }),
          insert: () => ({ error: null }),
        };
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
              return { error: null };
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

function signIn(auth: { isApiKey?: boolean; isOAuth?: boolean; keyId?: string }): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token', ...auth },
    error: null,
  });
}

function createRequest(withPhoto = false): Request {
  const form = new FormData();
  form.set('name', 'Projeto Europa');
  form.set('publishingAccounts', JSON.stringify({ youtube: ['acct-1'] }));
  if (withPhoto) form.set('photoUploadId', PHOTO_UPLOAD_ID);
  return new Request('http://localhost/api/persona', { method: 'POST', body: form });
}

describe('POST /api/persona with an API key', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates the persona with no grant step, so the key reaches it at once', async () => {
    const calls = mockDatabase();
    signIn({ isApiKey: true, keyId: 'key-1' });

    const response = await POST(createRequest());
    const body = (await response.json()) as { personaId?: string };

    expect(response.status).toBe(200);
    expect(body.personaId).toBeTruthy();
    expect(calls.rpc).toEqual([]);
    expect(calls.deletedPersonas).toEqual([]);
  });

  it.each([
    ['a browser session', {}],
    ['an OAuth caller', { isOAuth: true }],
  ])('creates the persona for %s with no grant step', async (_label, auth) => {
    const calls = mockDatabase();
    signIn(auth);

    const response = await POST(createRequest());

    expect(response.status).toBe(200);
    expect(calls.rpc).toEqual([]);
  });

});
