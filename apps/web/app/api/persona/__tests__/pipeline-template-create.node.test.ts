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
import { PIPELINE_TEMPLATES } from '@/lib/contracts/persona-pipeline-templates';

const USER_ID = 'user-1';

interface Harness {
  rpc: Array<{ fn: string; args: Record<string, unknown> }>;
  events: string[];
  rolledBackTables: string[];
  removedPaths: string[][];
}

interface MockOptions {
  pipelineError?: { code: string; message: string } | null;
  grantError?: { code: string; message: string } | null;
  bindingInsertError?: { message: string; code?: string } | null;
  socialAccounts?: Array<Record<string, string>>;
  schedules?: Array<{ id: string }>;
}

function mockDatabase(options: MockOptions = {}): Harness {
  const harness: Harness = { rpc: [], events: [], rolledBackTables: [], removedPaths: [] };
  const client = {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      harness.events.push(`rpc:${fn}`);
      harness.rpc.push({ fn, args });
      if (fn === 'save_persona_pipeline') return { data: null, error: options.pipelineError ?? null };
      return { data: null, error: options.grantError ?? null };
    }),
    storage: {
      from: () => ({
        upload: async () => ({ data: {}, error: null }),
        remove: async (paths: string[]) => {
          harness.removedPaths.push(paths);
          return { error: null };
        },
      }),
    },
    from: (table: string) => {
      if (table === 'social_accounts') {
        return {
          select: () => ({
            eq: async () => ({
              data: options.socialAccounts ?? [{ provider: 'youtube', provider_account_id: 'acct-1' }],
              error: null,
            }),
          }),
        };
      }
      if (table === 'persona_default_accounts') {
        return {
          delete: () => ({ eq: async () => ({ error: null }) }),
          insert: () => {
            harness.events.push('binding:insert');
            return { error: options.bindingInsertError ?? null };
          },
        };
      }
      if (table === 'personas') {
        return {
          insert: (values: { id: string }) => ({
            select: () => ({ single: async () => ({ data: { id: values.id }, error: null }) }),
          }),
          select: () => {
            const builder: Record<string, unknown> = {
              eq: vi.fn(() => builder),
              maybeSingle: async () => ({ data: { id: 'persona-uuid-1' }, error: null }),
              then: (resolve: (value: unknown) => void) =>
                resolve({ data: { id: 'persona-uuid-1' }, error: null, count: 1 }),
            };
            return builder;
          },
          delete: () => ({
            eq: () => ({
              eq: async () => {
                harness.events.push('delete:personas');
                harness.rolledBackTables.push('personas');
                return { error: null };
              },
            }),
          }),
        };
      }
      if (table === 'schedules') {
        return {
          select: () => {
            const builder: Record<string, unknown> = {
              eq: vi.fn(() => builder),
              then: (resolve: (value: unknown) => void) =>
                resolve({ data: options.schedules ?? [], error: null }),
            };
            return builder;
          },
          delete: () => ({
            eq: () => ({
              eq: async () => {
                harness.events.push('delete:schedules');
                harness.rolledBackTables.push('schedules');
                return { error: null };
              },
            }),
          }),
        };
      }
      if (table === 'scheduled_posts' || table === 'post_metrics') {
        const builder: Record<string, unknown> = {
          delete: vi.fn(() => {
            harness.events.push(`delete:${table}`);
            harness.rolledBackTables.push(table);
            return builder;
          }),
          in: vi.fn(() => builder),
          eq: vi.fn(() => builder),
          then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }),
        };
        return builder;
      }
      return {
        insert: (values: { id: string }) => ({
          select: () => ({ single: async () => ({ data: { id: values.id }, error: null }) }),
        }),
      };
    },
  };
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
  return harness;
}

function signIn(auth: Record<string, unknown>): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token', ...auth },
    error: null,
  } as never);
}

function createRequest(fields: Record<string, string> = {}): Request {
  const form = new FormData();
  form.set('name', 'Projeto Europa');
  form.set('publishingAccounts', JSON.stringify({ youtube: ['acct-1'] }));
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return new Request('http://localhost/api/persona', { method: 'POST', body: form });
}

describe('POST /api/persona pipeline template (D4)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['cookie session', {}, false],
    ['api key', { isApiKey: true, keyId: 'key-1', personaIds: [] }, true],
    ['oauth', { isOAuth: true }, true],
  ])('saves the chosen template for %s with machine=%s', async (_label, auth, machine) => {
    const harness = mockDatabase();
    signIn(auth as Record<string, unknown>);

    const response = await POST(createRequest({ pipelineTemplate: 'auto' }));
    const body = (await response.json()) as { personaId?: string };

    expect(response.status).toBe(200);
    expect(harness.rpc[0]?.fn).toBe('save_persona_pipeline');
    expect(harness.rpc[0]?.args).toMatchObject({
      p_user_id: USER_ID,
      p_persona_id: body.personaId,
      p_slug: 'default',
      p_name: 'Pipeline',
      p_is_default: true,
      p_machine: machine,
    });
    expect(harness.rpc[0]?.args.p_nodes).toEqual(PIPELINE_TEMPLATES.auto.graph.nodes);
    expect(harness.rpc[0]?.args.p_edges).toEqual(PIPELINE_TEMPLATES.auto.graph.edges);
    expect(harness.rolledBackTables).toEqual([]);
  });

  it('absent pipelineTemplate uses the default template graph', async () => {
    const harness = mockDatabase();
    signIn({});

    const response = await POST(createRequest());

    expect(response.status).toBe(200);
    expect(harness.rpc[0]?.args.p_nodes).toEqual(PIPELINE_TEMPLATES.default.graph.nodes);
    expect(harness.rpc[0]?.args.p_edges).toEqual(PIPELINE_TEMPLATES.default.graph.edges);
  });

  it.each(['default', 'auto', 'review-first'])('api key may create with %s template', async (slug) => {
    const harness = mockDatabase();
    signIn({ isApiKey: true, keyId: 'key-1', personaIds: [] });

    const response = await POST(createRequest({ pipelineTemplate: slug }));

    expect(response.status).toBe(200);
    expect(harness.rpc.map((call) => call.fn)).toEqual(['save_persona_pipeline', 'grant_created_persona_to_api_key']);
  });

  it('rejects an invalid pipelineTemplate with 400 before any insert or rpc', async () => {
    const harness = mockDatabase();
    signIn({});

    const response = await POST(createRequest({ pipelineTemplate: 'bogus' }));
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(400);
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(harness.rpc).toEqual([]);
    expect(harness.events).toEqual([]);
  });

  it('orders binding, pipeline save, then key grant last', async () => {
    const harness = mockDatabase();
    signIn({ isApiKey: true, keyId: 'key-1', personaIds: [] });

    const response = await POST(createRequest({ pipelineTemplate: 'review-first' }));

    expect(response.status).toBe(200);
    expect(harness.events).toEqual([
      'binding:insert',
      'rpc:save_persona_pipeline',
      'rpc:grant_created_persona_to_api_key',
    ]);
  });

  it('pipeline RPC failure rolls back non-FK rows in order and returns 500 INTERNAL_ERROR without granting', async () => {
    const harness = mockDatabase({
      pipelineError: { code: '57014', message: 'pipeline down' },
      schedules: [{ id: 'sched-1' }],
    });
    signIn({ isApiKey: true, keyId: 'key-1', personaIds: [] });

    const response = await POST(createRequest({ pipelineTemplate: 'auto' }));
    const body = (await response.json()) as { code?: string; error?: string };

    expect(response.status).toBe(500);
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(body.error).toBe('Failed to save the persona pipeline.');
    expect(harness.rpc.map((call) => call.fn)).toEqual(['save_persona_pipeline']);
    expect(harness.rolledBackTables).toEqual(['scheduled_posts', 'post_metrics', 'schedules', 'personas']);
  });

  it('key grant failure rolls back and returns 500 INTERNAL_ERROR', async () => {
    const harness = mockDatabase({ grantError: { code: '57014', message: 'grant down' } });
    signIn({ isApiKey: true, keyId: 'key-1', personaIds: [] });

    const response = await POST(createRequest());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(500);
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(harness.rpc.map((call) => call.fn)).toEqual(['save_persona_pipeline', 'grant_created_persona_to_api_key']);
    expect(harness.rolledBackTables).toContain('personas');
  });

  it('binding backend failure returns 500 INTERNAL_ERROR and rolls back before any pipeline rpc', async () => {
    const harness = mockDatabase({ bindingInsertError: { message: 'db down' } });
    signIn({});

    const response = await POST(createRequest());
    const body = (await response.json()) as { code?: string; error?: string };

    expect(response.status).toBe(500);
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(body.error).toBe('Failed to bind publishing accounts to the persona.');
    expect(harness.rpc).toEqual([]);
    expect(harness.rolledBackTables).toContain('personas');
  });

  it('binding validation failure keeps 400 INVALID_PROVIDER_ACCOUNT and rolls back', async () => {
    const harness = mockDatabase({ socialAccounts: [] });
    signIn({});

    const response = await POST(createRequest());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(400);
    expect(body.code).toBe('INVALID_PROVIDER_ACCOUNT');
    expect(harness.rpc).toEqual([]);
    expect(harness.rolledBackTables).toContain('personas');
  });

  it('scoped key with empty selection still creates and grants after pipeline save', async () => {
    const harness = mockDatabase();
    signIn({ isApiKey: true, keyId: 'key-1', personaIds: [] });

    const response = await POST(createRequest({ pipelineTemplate: 'default' }));
    const body = (await response.json()) as { personaId?: string };

    expect(response.status).toBe(200);
    expect(harness.rpc[1]?.args).toMatchObject({ p_api_key_id: 'key-1', p_persona_id: body.personaId });
    expect(harness.rolledBackTables).toEqual([]);
  });

  it('successful grant is the last step: no rollback after success', async () => {
    const harness = mockDatabase();
    signIn({ isApiKey: true, keyId: 'key-1', personaIds: ['other'] });

    const response = await POST(createRequest({ photoUploadId: PHOTO_UPLOAD_ID }));

    expect(response.status).toBe(200);
    expect(harness.events).toEqual([
      'binding:insert',
      'rpc:save_persona_pipeline',
      'rpc:grant_created_persona_to_api_key',
    ]);
    expect(harness.rolledBackTables).toEqual([]);
    expect(harness.removedPaths.flat()).toEqual([
      'user-1/persona-photos/22222222-2222-4222-8222-222222222222.png',
    ]);
  });
});
