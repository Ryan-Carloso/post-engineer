import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { POST } from '../route';
import { DCR_MAX_BODY_BYTES, DCR_MAX_REDIRECT_URIS } from '@/lib/oauth/dcr-limits';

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

import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { logger } from '@/lib/logger';

function serviceClient(insertResult: { error: unknown }) {
  const rpc = vi.fn().mockResolvedValue(insertResult);
  return { rpc };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('POST /oauth/register', () => {
  it('registers a public client and returns its id', async () => {
    const supabase = serviceClient({ error: null });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(
      supabase as unknown as ReturnType<typeof createSupabaseServiceClient>,
    );

    const request = new Request('https://post-engineer.com/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: ['https://chatgpt.com/connector/callback'],
        client_name: 'ChatGPT',
      }),
    });
    const response = await POST(request);
    expect(response.status).toBe(201);
    const body = (await response.json()) as Record<string, unknown>;
    expect(typeof body.client_id).toBe('string');
    expect((body.client_id as string).startsWith('mcp_client_')).toBe(true);
    expect(body.token_endpoint_auth_method).toBe('none');
    expect(supabase.rpc).toHaveBeenCalledExactlyOnceWith('register_mcp_client', {
      p_client_id: body.client_id,
      p_client_name: 'ChatGPT',
      p_redirect_uris: ['https://chatgpt.com/connector/callback'],
    });
  });

  it('rejects invalid metadata and database failures', async () => {
    const bad = new Request('https://post-engineer.com/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirect_uris: ['http://evil.example/cb'] }),
    });
    expect((await POST(bad)).status).toBe(400);

    const supabase = serviceClient({ error: new Error('db down') });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(
      supabase as unknown as ReturnType<typeof createSupabaseServiceClient>,
    );
    const request = new Request('https://post-engineer.com/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirect_uris: ['https://chatgpt.com/connector/callback'] }),
    });
    expect((await POST(request)).status).toBe(500);
  });

  it('logs when the client insert fails', async () => {
    const dbError = new Error('db down');
    const supabase = serviceClient({ error: dbError });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(
      supabase as unknown as ReturnType<typeof createSupabaseServiceClient>,
    );
    const request = new Request('https://post-engineer.com/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirect_uris: ['https://chatgpt.com/connector/callback'] }),
    });
    expect((await POST(request)).status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('registration failed'),
      dbError,
    );
  });
});

describe('POST /oauth/register rate limiting', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.stubEnv('VERCEL', '1');
  });
  it('returns 429 after the oauthRegister profile limit is exhausted', async () => {
    const { RATE_LIMITS } = await import('@/lib/rate-limit');
    const headers = {
      'Content-Type': 'application/json',
      'x-vercel-forwarded-for': '10.250.0.2',
    };
    const url = 'https://post-engineer.com/oauth/register';
    for (let i = 0; i < RATE_LIMITS.oauthRegister.limit; i++) {
      const res = await POST(new Request(url, { method: 'POST', headers, body: '{}' }));
      expect(res.status).not.toBe(429);
    }
    const blocked = await POST(new Request(url, { method: 'POST', headers, body: '{}' }));
    expect(blocked.status).toBe(429);
  });

  it('returns 429 when many addresses together pass the total limit, without storing a client', async () => {
    const { RATE_LIMITS } = await import('@/lib/rate-limit');
    vi.useFakeTimers({ now: Date.now() + 10 * 60_000 });
    try {
      const supabase = serviceClient({ error: null });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(
        supabase as unknown as ReturnType<typeof createSupabaseServiceClient>,
      );
      const register = (index: number) =>
        POST(new Request('https://post-engineer.com/oauth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-vercel-forwarded-for': `10.251.${Math.floor(index / 200)}.${index % 200}` },
          body: JSON.stringify({ redirect_uris: ['https://chatgpt.com/connector/callback'] }),
        }));
      const limit = RATE_LIMITS.oauthRegisterTotal.limit;
      for (let index = 0; index < limit; index += 1) expect((await register(index)).status).toBe(201);
      expect((await register(limit)).status).toBe(429);
      expect(supabase.rpc).toHaveBeenCalledTimes(limit);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('POST /oauth/register size caps', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.stubEnv('VERCEL', '1');
  });

  function registerRequest(ip: string, body: string): Request {
    return new Request('https://post-engineer.com/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-vercel-forwarded-for': ip },
      body,
    });
  }

  it('returns 413 for a body over the byte cap before parsing or inserting', async () => {
    const supabase = serviceClient({ error: null });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(
      supabase as unknown as ReturnType<typeof createSupabaseServiceClient>,
    );
    const padding = 'x'.repeat(DCR_MAX_BODY_BYTES);
    const body = JSON.stringify({
      redirect_uris: ['https://chatgpt.com/connector/callback'],
      client_name: 'ChatGPT',
      padding,
    });
    const response = await POST(registerRequest('10.250.1.1', body));
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({
      error: `Request body must be at most ${DCR_MAX_BODY_BYTES} bytes.`,
    });
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('returns 400 for too many redirect_uris without inserting', async () => {
    const supabase = serviceClient({ error: null });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(
      supabase as unknown as ReturnType<typeof createSupabaseServiceClient>,
    );
    const uris = Array.from({ length: DCR_MAX_REDIRECT_URIS + 1 }, (_, i) => `https://a.example/${i}`);
    const response = await POST(registerRequest('10.250.1.2', JSON.stringify({ redirect_uris: uris })));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: `redirect_uris must contain at most ${DCR_MAX_REDIRECT_URIS} entries.`,
    });
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('still returns 400 for a malformed body within the cap', async () => {
    const response = await POST(registerRequest('10.250.1.3', '{not json'));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Request body must be JSON.' });
  });
});
