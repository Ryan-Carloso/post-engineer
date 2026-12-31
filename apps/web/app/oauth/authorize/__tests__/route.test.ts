import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { generateKeyPair, exportPKCS8 } from 'jose';
import { GET } from '../route';
import { clearOAuthKeysCache } from '@/lib/oauth/keys';

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('@/lib/oauth/resolve-client', () => ({
  resolveClient: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn().mockReturnValue({}),
}));

import { resolveClient } from '@/lib/oauth/resolve-client';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getMcpResource } from '@/lib/oauth/config';
import { logger } from '@/lib/logger';

const ENV_KEYS = ['MCP_OAUTH_PRIVATE_KEY_PEM', 'NEXT_PUBLIC_APP_URL'] as const;
const previousEnv: Record<string, string | undefined> = {};

beforeAll(async () => {
  for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  process.env.MCP_OAUTH_PRIVATE_KEY_PEM = await exportPKCS8(privateKey);
  process.env.NEXT_PUBLIC_APP_URL = 'https://oauth-tunnel.ngrok.app';
  clearOAuthKeysCache();
});

afterAll(() => {
  for (const key of ENV_KEYS) {
    if (previousEnv[key] === undefined) delete process.env[key];
    else process.env[key] = previousEnv[key];
  }
  clearOAuthKeysCache();
});

const CLIENT = {
  clientName: 'ChatGPT',
  redirectUris: ['https://chatgpt.com/connector/callback'],
};

function authorizeUrl(origin = 'https://post-engineer.test'): string {
  const url = new URL('/oauth/authorize', origin);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', 'mcp_client_abc');
  url.searchParams.set('redirect_uri', 'https://chatgpt.com/connector/callback');
  url.searchParams.set('scope', 'mcp:tools');
  url.searchParams.set('state', 'xyz');
  url.searchParams.set('code_challenge', 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('resource', getMcpResource());
  return url.toString();
}

function sessionWith(user: { id: string } | null) {
  vi.mocked(createSupabaseServerClient).mockResolvedValue({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user }, error: null }) },
  } as never);
}

describe('GET /oauth/authorize', () => {
  it('rejects untrusted clients without redirecting', async () => {
    vi.mocked(resolveClient).mockResolvedValue(null);
    const response = await GET(new Request(authorizeUrl()));
    expect(response.status).toBe(400);
  });

  it('sends anonymous users to login preserving the request', async () => {
    vi.mocked(resolveClient).mockResolvedValue(CLIENT);
    sessionWith(null);
    const response = await GET(new Request(authorizeUrl('http://localhost:3434')));
    expect(response.status).toBe(307);
    const location = response.headers.get('location') ?? '';
    expect(location).toContain('https://oauth-tunnel.ngrok.app/login?next=');
    expect(decodeURIComponent(location)).toContain('next=/oauth/authorize?');
  });

  it('sends authenticated users to consent with a signed request', async () => {
    vi.mocked(resolveClient).mockResolvedValue(CLIENT);
    sessionWith({ id: 'user-1' });
    const response = await GET(new Request(authorizeUrl('http://localhost:3434')));
    expect(response.status).toBe(307);
    const location = response.headers.get('location') ?? '';
    expect(location).toContain('https://oauth-tunnel.ngrok.app/oauth/consent?request=');
  });

  it('answers validation errors with a local interstitial naming the destination, not a redirect', async () => {
    vi.mocked(resolveClient).mockResolvedValue(CLIENT);
    const url = new URL(authorizeUrl());
    url.searchParams.set('response_type', 'token');
    const response = await GET(new Request(url));
    expect(response.status).toBe(400);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.text();
    expect(body).toContain('chatgpt.com');
    expect(body).toContain('unsupported_response_type');
    expect(body).toContain(
      'href="https://chatgpt.com/connector/callback?error=unsupported_response_type&amp;error_description=Only+response_type%3Dcode+is+supported.&amp;state=xyz"',
    );
    expect(body).not.toContain('http-equiv="refresh"');
  });

  it('names a self-registered destination host and waits for a click instead of bouncing pre-auth', async () => {
    vi.mocked(resolveClient).mockResolvedValue({
      clientName: 'Anyone',
      redirectUris: ['https://evil.example/cb'],
    });
    const url = new URL(authorizeUrl());
    url.searchParams.set('redirect_uri', 'https://evil.example/cb');
    url.searchParams.set('response_type', 'token');
    const response = await GET(new Request(url));
    expect(response.status).toBe(400);
    expect(response.headers.get('location')).toBeNull();
    const body = await response.text();
    expect(body).toContain('evil.example');
    expect(body).toContain(
      'href="https://evil.example/cb?error=unsupported_response_type&amp;error_description=Only+response_type%3Dcode+is+supported.&amp;state=xyz"',
    );
    expect(body).not.toContain('http-equiv="refresh"');
  });

  it('names a local destination as a program on this computer', async () => {
    vi.mocked(resolveClient).mockResolvedValue({
      clientName: 'Local MCP',
      redirectUris: ['http://localhost:3000/cb'],
    });
    const url = new URL(authorizeUrl());
    url.searchParams.set('redirect_uri', 'http://localhost:3000/cb');
    url.searchParams.set('response_type', 'token');
    const response = await GET(new Request(url));
    expect(response.status).toBe(400);
    expect(response.headers.get('location')).toBeNull();
    const body = await response.text();
    expect(body).toContain('programa neste computador');
    expect(body).not.toContain('será entregue a este endereço');
    expect(body).toContain('<strong>localhost:3000</strong>');
    expect(body).toContain(
      'href="http://localhost:3000/cb?error=unsupported_response_type&amp;error_description=Only+response_type%3Dcode+is+supported.&amp;state=xyz"',
    );
  });

  it('escapes the error target it renders on the interstitial', async () => {
    vi.mocked(resolveClient).mockResolvedValue(CLIENT);
    const url = new URL(authorizeUrl());
    url.searchParams.set('response_type', 'token');
    url.searchParams.set('state', '"><script>alert(1)</script>');
    const response = await GET(new Request(url));
    const body = await response.text();
    expect(body).not.toContain('<script>alert(1)');
    expect(body).toContain('&amp;state=');
    expect(body).not.toContain('&state=');
  });

  it('logs the rejection reason so a client failure is diagnosable', async () => {
    vi.mocked(resolveClient).mockResolvedValue(CLIENT);
    sessionWith({ id: 'user-1' });
    const url = new URL(authorizeUrl('http://localhost:3434'));
    url.searchParams.set('resource', 'https://evil.example');
    await GET(new Request(url));
    expect(vi.mocked(logger.warn)).toHaveBeenCalledWith(
      '[oauth/authorize] rejected',
      expect.objectContaining({ error: 'invalid_target' }),
    );
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    'http://evil.example/cb',
    'https://chatgpt.com/connector/callback#frag',
  ])(
    'answers 400 without a redirect for the unsafe registered redirect_uri %s',
    async (unsafe) => {
      vi.mocked(resolveClient).mockResolvedValue({ clientName: 'Bad', redirectUris: [unsafe] });
      const url = new URL(authorizeUrl());
      url.searchParams.set('redirect_uri', unsafe);
      url.searchParams.set('response_type', 'token');
      const response = await GET(new Request(url));
      expect(response.status).toBe(400);
      expect(response.headers.get('location')).toBeNull();
      expect(await response.json()).toEqual({ error: 'redirect_uri is not allowed.' });
    },
  );
});
