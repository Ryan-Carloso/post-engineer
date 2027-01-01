import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { generateKeyPair, exportPKCS8 } from 'jose';
import { POST } from '../route';
import { clearOAuthKeysCache, getOAuthKeys } from '@/lib/oauth/keys';
import { mintConsentRequest } from '@/lib/oauth/tokens';
import { getMcpResource } from '@/lib/oauth/config';

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));

const clientRow = vi.hoisted(() => ({ result: { data: { client_id: 'mcp_client_abc' }, error: null } as unknown }));

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => clientRow.result }) }) }),
  }),
}));

import { createSupabaseServerClient } from '@/lib/supabase/server';

const ENV_KEYS = ['MCP_OAUTH_PRIVATE_KEY_PEM', 'NEXT_PUBLIC_APP_URL'] as const;
const previousEnv: Record<string, string | undefined> = {};

beforeAll(async () => {
  for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  process.env.MCP_OAUTH_PRIVATE_KEY_PEM = await exportPKCS8(privateKey);
  process.env.NEXT_PUBLIC_APP_URL = 'https://post-engineer.test';
  clearOAuthKeysCache();
});

afterAll(() => {
  for (const key of ENV_KEYS) {
    if (previousEnv[key] === undefined) delete process.env[key];
    else process.env[key] = previousEnv[key];
  }
  clearOAuthKeysCache();
});

function sessionWith(user: { id: string } | null) {
  vi.mocked(createSupabaseServerClient).mockResolvedValue({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user }, error: null }) },
  } as never);
}

async function consentToken(
  sub = 'user-1',
  redirectUri = 'https://chatgpt.com/connector/callback',
  state = 'xyz',
): Promise<string> {
  const keys = await getOAuthKeys();
  return mintConsentRequest(keys, {
    sub,
    clientId: 'mcp_client_abc',
    redirectUri,
    scope: 'mcp:tools',
    resource: getMcpResource(),
    state,
    codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  });
}

function approveForm(request: string, decision: string): Request {
  const form = new FormData();
  form.set('request', request);
  form.set('decision', decision);
  return new Request('https://post-engineer.test/oauth/approve', {
    method: 'POST',
    body: form,
  });
}

describe('POST /oauth/approve', () => {
  it('issues a code on approval and denies with access_denied', async () => {
    sessionWith({ id: 'user-1' });

    const approved = await POST(approveForm(await consentToken(), 'approve'));
    expect(approved.status).toBe(200);
    expect(approved.headers.get('content-type')).toContain('text/html');
    expect(approved.headers.get('cache-control')).toBe('no-store');
    expect(approved.headers.get('location')).toBeNull();
    const approvedBody = await approved.text();
    expect(approvedBody).toContain(
      '<meta http-equiv="refresh" content="0;url=https://chatgpt.com/connector/callback?code=',
    );
    expect(approvedBody).toContain('&amp;state=xyz');
    expect(approvedBody).not.toContain('&state=xyz');

    const issued = decodeURIComponent((approvedBody.match(/[?&]code=([^&"]+)/) as string[])[1]);
    expect(issued).not.toContain('.');
    expect(Buffer.from(issued, 'base64').toString('utf8').split('.')).toHaveLength(3);

    const denied = await POST(approveForm(await consentToken(), 'deny'));
    expect(denied.status).toBe(200);
    expect(denied.headers.get('location')).toBeNull();
    expect(await denied.text()).toContain(
      '<meta http-equiv="refresh" content="0;url=https://chatgpt.com/connector/callback?error=access_denied',
    );
  });

  it('does not issue a code for a client that was removed, and still lets the user deny', async () => {
    sessionWith({ id: 'user-1' });
    const registered = clientRow.result;
    try {
      clientRow.result = { data: null, error: null };
      const removed = await POST(approveForm(await consentToken(), 'approve'));
      expect(removed.status).toBe(400);
      expect(await removed.json()).toEqual({ error: 'Unknown client.' });
      expect((await POST(approveForm(await consentToken(), 'deny'))).status).toBe(200);

      clientRow.result = { data: null, error: { message: 'client store down' } };
      const failed = await POST(approveForm(await consentToken(), 'approve'));
      expect(failed.status).toBe(500);
      expect(await failed.json()).toEqual({ error: 'server_error' });
    } finally {
      clientRow.result = registered;
    }
  });

  it('escapes the callback URL it renders', async () => {
    sessionWith({ id: 'user-1' });
    const response = await POST(
      approveForm(await consentToken('user-1', undefined, '"><img src=x>&next=1'), 'approve'),
    );
    const body = await response.text();
    expect(body).not.toContain('<img');
    expect(body).toContain('%22%3E%3Cimg+src%3Dx%3E');
    expect(body).toContain('&amp;state=');
    expect(body).not.toContain('&state=');
  });

  it('rejects mismatched sessions and invalid requests', async () => {
    sessionWith({ id: 'user-other' });
    const mismatch = await POST(approveForm(await consentToken(), 'approve'));
    expect(mismatch.status).toBe(401);

    sessionWith({ id: 'user-1' });
    const invalid = await POST(approveForm('not-a-token', 'approve'));
    expect(invalid.status).toBe(400);
  });

  it.each(['javascript:alert(1)', 'data:text/html,x', 'http://evil.example/cb', 'https://ok.example/cb#f'])(
    'never redirects to the unsafe redirect_uri %s',
    async (unsafe) => {
      sessionWith({ id: 'user-1' });
      for (const decision of ['approve', 'deny']) {
        const response = await POST(approveForm(await consentToken('user-1', unsafe), decision));
        expect(response.status).toBe(400);
        expect(response.headers.get('location')).toBeNull();
        expect(await response.json()).toEqual({ error: 'redirect_uri is not allowed.' });
      }
    },
  );
});
