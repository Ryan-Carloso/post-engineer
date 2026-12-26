import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/storage/r2-objects', async () => (await import('@/test/r2-objects-mock')).r2ObjectsMock());

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));

vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));

import { GET } from '../list/route';
import { ListPersonasResponseSchema } from '@/lib/contracts/personas';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { logger } from '@/lib/logger';
import { headR2Object } from '@/lib/storage/r2-objects';

const USER_ID = 'user-uuid-1';

const PERSONAS = [
  {
    id: 'p-1',
    name: 'Ana',
    photo_path: `${USER_ID}/foto.png`,
    avatar_url: null,
    created_at: '2026-08-29T00:00:00Z',
  },
  {
    id: 'p-2',
    name: 'Robo',
    photo_path: null,
    avatar_url: 'data:image/png;base64,IA',
    created_at: '2026-08-29T01:00:00Z',
  },
];

function mockAuth(
  overrides: {
    user?: { id: string } | null;
    isApiKey?: boolean;
    personaIds?: string[] | null;
  } = {},
) {
  vi.mocked(requireSupabaseSession).mockResolvedValue(
    overrides.user === null
      ? {
        auth: null,
        error: new Response(JSON.stringify({ error: 'Authentication required.' }), {
          status: 401,
        }) as never,
      }
      : {
        auth: {
          userId: USER_ID,
          accessToken: 'token',
          isApiKey: overrides.isApiKey,
          personaIds: overrides.personaIds,
        },
        error: null,
      },
  );
}

const BINDING_ROWS = [
  { persona_id: 'p-1', provider: 'youtube', provider_account_id: 'yt-1' },
  { persona_id: 'p-1', provider: 'instagram', provider_account_id: 'ig-1' },
  { persona_id: 'p-2', provider: 'youtube', provider_account_id: 'yt-2' },
];

const EMPTY_BINDING = {
  youtube: [],
  instagram: [],
  bluesky: [],
  linkedin: [],
  threads: [],
  facebook: [],
  pinterest: [],
  '3speak': [],
  rumble: [],
  fanvue: [],
  telegram: [],
  tumblr: [], ghost: [],
  wordpress: [],
  blogger: [],
  devto: [],
  mastodon: [],
  hashnode: [],
};

function mockSupabase(
  overrides: {
    user?: { id: string } | null;
    error?: { message: string } | null;
    bindingsError?: { message: string } | null;
    bindings?: typeof BINDING_ROWS;
    signErrorPaths?: string[];
    signThrowPaths?: string[];
    signEmptyUrlPaths?: string[];
    signNullDataPaths?: string[];
    isApiKey?: boolean;
    personaIds?: string[] | null;
    personas?: Array<{
      id: string;
      name: string;
      photo_path: string | null;
      avatar_url: string | null;
      created_at: string;
    }>;
  } = {},
) {
  mockAuth(overrides);
  const signed: string[] = [];
  const bindingFilters: { personaIds?: string[] } = {};
  const personas = overrides.personas ?? PERSONAS;
  const client = {
    from: vi.fn((table: string) => {
      if (table === 'persona_default_accounts') {
        return {
          select: vi.fn(() => ({
            in: vi.fn(async (_col: string, ids: string[]) => {
              bindingFilters.personaIds = ids;
              if (overrides.bindingsError) {
                return { data: null, error: overrides.bindingsError };
              }
              const rows = (overrides.bindings ?? BINDING_ROWS).filter((row) => ids.includes(row.persona_id));
              return { data: rows, error: null };
            }),
          })),
        };
      }
      return {
        select: vi.fn(() => ({
          eq: vi.fn(() => {
            const finish = async () => ({
              data: overrides.error ? null : personas,
              error: overrides.error ?? null,
            });
            return {
              in: vi.fn((_col: string, ids: string[]) => ({
                order: vi.fn(async () => ({
                  data: overrides.error ? null : personas.filter((p) => ids.includes(p.id)),
                  error: overrides.error ?? null,
                })),
              })),
              order: vi.fn(finish),
            };
          }),
        })),
      };
    }),
    storage: {
      from: vi.fn(() => ({
        createSignedUrl: vi.fn(async (path: string, _expires: number) => {
          signed.push(path);
          if (overrides.signErrorPaths?.includes(path)) {
            return { data: { signedUrl: 'https://bad.example/signed' }, error: { message: 'sign failed' } };
          }
          if (overrides.signThrowPaths?.includes(path)) {
            throw new Error('signed url transport failed');
          }
          if (overrides.signEmptyUrlPaths?.includes(path)) {
            return { data: { signedUrl: '' }, error: null };
          }
          if (overrides.signNullDataPaths?.includes(path)) {
            return { data: null, error: null };
          }
          return { data: { signedUrl: `https://supabase.test/signed/${path}` }, error: null };
        }),
      })),
    },
  };
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  return { client, signed, bindingFilters };
}

describe('GET /api/persona/list', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('retorna 401 sem sessão', async () => {
    mockSupabase({ user: null });

    const res = await GET(new Request('http://localhost:3434/api/persona/list'));
    const body = (await res.json()) as { authenticated: boolean };

    expect(res.status).toBe(401);
    expect(body.authenticated).toBe(false);
  });

  it('retorna personas do usuário com signed URLs', async () => {
    mockSupabase();

    const res = await GET(new Request('http://localhost:3434/api/persona/list'));
    const body = (await res.json()) as {
      authenticated: boolean;
      personas: Array<{
        id: string;
        name: string;
        photoUrl?: string;
        avatarUrl?: string;
      }>;
    };

    expect(res.status).toBe(200);
    expect(ListPersonasResponseSchema.safeParse(body).success).toBe(true);
    expect(body.authenticated).toBe(true);
    expect(body.personas).toHaveLength(2);

    const [ana, robo] = body.personas;
    expect(ana).toMatchObject({
      id: 'p-1',
      name: 'Ana',
      photoUrl: 'https://supabase.test/signed/user-uuid-1/foto.png',
    });
    expect(ana.avatarUrl).toBeUndefined();
    expect(robo).toMatchObject({
      id: 'p-2',
      name: 'Robo',
      avatarUrl: 'data:image/png;base64,IA',
    });
    expect(robo.photoUrl).toBeUndefined();
    expect(Object.keys(ana).sort()).toEqual(['aiLabel', 'boundAccounts', 'createdAt', 'id', 'name', 'photoUrl']);
  });

  it('returns the bound publishing accounts per persona', async () => {
    const { bindingFilters } = mockSupabase();

    const res = await GET(new Request('http://localhost:3434/api/persona/list'));
    const body = (await res.json()) as {
      personas: Array<{ id: string; boundAccounts?: Record<string, string[]> }>;
    };

    expect(res.status).toBe(200);
    expect(body.personas[0].boundAccounts).toEqual({
      ...EMPTY_BINDING,
      youtube: ['yt-1'],
      instagram: ['ig-1'],
    });
    expect(body.personas[1].boundAccounts).toEqual({ ...EMPTY_BINDING, youtube: ['yt-2'] });
    expect(bindingFilters.personaIds).toEqual(['p-1', 'p-2']);
  });

  it('returns an empty binding for a persona with no bound accounts', async () => {
    mockSupabase({
      personas: [
        {
          id: 'p-blank',
          name: 'Blank',
          photo_path: null,
          avatar_url: null,
          created_at: '2026-08-29T00:00:00Z',
        },
      ],
      bindings: [],
    });

    const res = await GET(new Request('http://localhost:3434/api/persona/list'));
    const body = (await res.json()) as {
      personas: Array<{ id: string; boundAccounts?: Record<string, string[]> }>;
    };

    expect(res.status).toBe(200);
    expect(body.personas).toHaveLength(1);
    expect(body.personas[0].boundAccounts).toEqual(EMPTY_BINDING);
  });

  it('returns 500 when the binding query fails', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    mockSupabase({ bindingsError: { message: 'bindings down' } });

    const res = await GET(new Request('http://localhost:3434/api/persona/list'));

    expect(res.status).toBe(500);
    const call = errorSpy.mock.calls.find((c) => String(c[0]).includes('persona_default_accounts query failed'));
    expect(call).toBeDefined();
    expect(call?.[1]).toBeInstanceOf(Error);
    expect((call?.[1] as Error).message).toContain('bindings down');
    expect(await res.json()).toMatchObject({ success: false, error: 'Failed to list personas.', code: 'INTERNAL_ERROR' });
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('[GET /api/persona/list] 500 Failed to list personas.'),
      undefined,
      expect.objectContaining({ route: 'GET /api/persona/list', code: 'INTERNAL_ERROR' }),
    );
  });

  it('does not let a scoped key see another persona binding', async () => {
    const { bindingFilters } = mockSupabase({
      isApiKey: true,
      personaIds: ['p-1'],
    });

    const res = await GET(new Request('http://localhost:3434/api/persona/list'));
    const body = (await res.json()) as { personas: Array<{ id: string; boundAccounts?: Record<string, string[]> }> };

    expect(body.personas.map((p) => p.id)).toEqual(['p-1']);
    expect(bindingFilters.personaIds).toEqual(['p-1']);
    expect(body.personas[0].boundAccounts).toEqual({
      ...EMPTY_BINDING,
      youtube: ['yt-1'],
      instagram: ['ig-1'],
    });
  });

  it('retorna 500 quando a query falha', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    mockSupabase({ error: { message: 'db down' } });

    const res = await GET(new Request('http://localhost:3434/api/persona/list'));

    expect(res.status).toBe(500);
    const call = errorSpy.mock.calls.find((c) => String(c[0]).includes('query failed'));
    expect(call).toBeDefined();
    expect(typeof call?.[1]).not.toBe('string');
    expect(call?.[1]).toMatchObject({ message: 'db down' });
    expect(await res.json()).toMatchObject({ success: false, error: 'Failed to list personas.', code: 'INTERNAL_ERROR' });
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('[GET /api/persona/list] 500 Failed to list personas.'),
      undefined,
      expect.objectContaining({ route: 'GET /api/persona/list', code: 'INTERNAL_ERROR' }),
    );
  });

  it('omits photoUrl when createSignedUrl returns error even if data.signedUrl is set', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    mockSupabase({ signErrorPaths: [`${USER_ID}/foto.png`] });

    const res = await GET(new Request('http://localhost:3434/api/persona/list'));
    const body = (await res.json()) as { personas: Array<{ photoUrl?: string }> };

    expect(res.status).toBe(200);
    expect(body.personas[0].photoUrl).toBeUndefined();
    expect(errorSpy.mock.calls.some((call) => String(call[0]).includes('photo sign failed'))).toBe(true);
    const call = errorSpy.mock.calls.find((c) => String(c[0]).includes('photo sign failed'));
    expect(typeof call?.[1]).not.toBe('string');
    expect(call?.[1]).toMatchObject({ message: 'sign failed' });
  });

  it('swallows a thrown signing failure without an unhandled rejection', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    mockSupabase({ signThrowPaths: [`${USER_ID}/foto.png`] });
    const leaked = vi.fn();
    process.on('unhandledRejection', leaked);
    try {
      const res = await GET(new Request('http://localhost:3434/api/persona/list'));
      const body = (await res.json()) as { personas: Array<{ photoUrl?: string }> };

      expect(res.status).toBe(200);
      expect(body.personas[0].photoUrl).toBeUndefined();
      expect(errorSpy.mock.calls.some((call) => String(call[0]).includes('photo sign failed'))).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(leaked).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', leaked);
    }
  });

  it('logs an Error cause when createSignedUrl returns no signedUrl and no error', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    mockSupabase({ signEmptyUrlPaths: [`${USER_ID}/foto.png`] });

    const res = await GET(new Request('http://localhost:3434/api/persona/list'));

    expect(res.status).toBe(200);
    const call = errorSpy.mock.calls.find((c) => String(c[0]).includes('photo sign failed'));
    expect(call?.[1]).toBeInstanceOf(Error);
    expect((call?.[1] as Error).message).toBe('no url');
  });

  it('keeps a private photo on one signed URL for half an hour, on any server process, and lets it expire within 90 minutes', async () => {
    vi.stubEnv('R2_ACCOUNT_ID', 'acct123');
    vi.stubEnv('R2_ACCESS_KEY_ID', 'AKIDEXAMPLE');
    vi.stubEnv('R2_SECRET_ACCESS_KEY', 'secret-example');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.mocked(headR2Object).mockResolvedValue({ sizeBytes: 3 });
    try {
      const photoUrlAt = async (iso: string): Promise<string> => {
        vi.setSystemTime(new Date(iso));
        mockSupabase();
        const res = await GET(new Request('http://localhost:3434/api/persona/list'));
        const body = ListPersonasResponseSchema.parse(await res.json());
        return body.personas[0].photoUrl ?? 'no photo';
      };
      const first = await photoUrlAt('2026-12-11T13:04:00.000Z');
      const params = new URL(first).searchParams;
      expect(params.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
      expect(params.get('X-Amz-Date')).toBe('20261211T130000Z');
      expect(params.get('X-Amz-Expires')).toBe('5400');
      await expect(photoUrlAt('2026-12-11T13:29:59.000Z')).resolves.toBe(first);
      await expect(photoUrlAt('2026-12-11T13:30:00.000Z')).resolves.not.toBe(first);
    } finally {
      vi.mocked(headR2Object).mockReset();
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it('signs a photo_path shared by multiple personas only once', async () => {
    const sharedPath = `${USER_ID}/shared.png`;
    const { signed } = mockSupabase({
      personas: [
        {
          id: 'p-1',
          name: 'Ana',
          photo_path: sharedPath,
          avatar_url: null,
          created_at: '2026-08-29T00:00:00Z',
        },
        {
          id: 'p-2',
          name: 'Robo',
          photo_path: sharedPath,
          avatar_url: null,
          created_at: '2026-08-29T01:00:00Z',
        },
      ],
      bindings: [],
    });

    const res = await GET(new Request('http://localhost:3434/api/persona/list'));
    const body = (await res.json()) as { personas: Array<{ photoUrl?: string }> };

    expect(res.status).toBe(200);
    expect(signed).toEqual([sharedPath]);
    expect(body.personas.map((p) => p.photoUrl)).toEqual([
      `https://supabase.test/signed/${sharedPath}`,
      `https://supabase.test/signed/${sharedPath}`,
    ]);
  });

  it('starts photo signing before the bindings query resolves', async () => {
    mockAuth();
    const events: string[] = [];
    let releaseBindings: () => void = () => undefined;
    const bindingsGate = new Promise<void>((resolve) => {
      releaseBindings = resolve;
    });
    const photoPath = `${USER_ID}/foto.png`;
    const client = {
      from: vi.fn((table: string) => {
        if (table === 'persona_default_accounts') {
          return {
            select: vi.fn(() => ({
              in: vi.fn(async () => {
                await bindingsGate;
                events.push('bindings');
                return { data: [], error: null };
              }),
            })),
          };
        }
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(async () => ({
                data: [
                  {
                    id: 'p-1',
                    name: 'Ana',
                    photo_path: photoPath,
                    avatar_url: null,
                    created_at: '2026-08-29T00:00:00Z',
                  },
                ],
                error: null,
              })),
            })),
          })),
        };
      }),
      storage: {
        from: vi.fn(() => ({
          createSignedUrl: vi.fn(async (path: string) => {
            events.push('sign');
            return { data: { signedUrl: `https://supabase.test/signed/${path}` }, error: null };
          }),
        })),
      },
    };
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const responsePromise = GET(new Request('http://localhost:3434/api/persona/list'));
    await vi.waitFor(() => {
      expect(events).toContain('sign');
    });

    releaseBindings();
    const res = await responsePromise;

    expect(res.status).toBe(200);
    expect(events).toEqual(['sign', 'bindings']);
  });

});
