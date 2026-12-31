import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const onUserActivity = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/lib/dispatch/user-activity', () => ({ onUserActivity }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({})) }));
vi.mock('@/lib/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/access')>()),
  accountExists: vi.fn(async () => true),
}));
vi.mock('@/lib/mcp-tool-telemetry', () => ({ noteMcpToolCaller: vi.fn() }));

import * as apiKeysModule from '../api-keys';
import { getMcpResource } from '../oauth/config';
import { requireSupabaseSession } from '../request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const API_KEY = 'pe_live_1234567890abcdef1234567890abcdef';

function cookieSession(sub: string | null): void {
  const client = {
    auth: {
      getClaims: vi.fn().mockResolvedValue(
        sub === null ? { data: null, error: new Error('invalid') } : { data: { claims: { sub } }, error: null },
      ),
      getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'cookie-token' } }, error: null }),
    },
  };
  vi.mocked(createSupabaseServerClient).mockResolvedValue(client as unknown as SupabaseClient);
}

describe('requireSupabaseSession user-activity hook', () => {
  const previous: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const key of ['MCP_OAUTH_PRIVATE_KEY_PEM', 'NEXT_PUBLIC_APP_URL']) previous[key] = process.env[key];
    const { generateKeyPair, exportPKCS8 } = await import('jose');
    const { privateKey } = await generateKeyPair('ES256', { extractable: true });
    process.env.MCP_OAUTH_PRIVATE_KEY_PEM = await exportPKCS8(privateKey);
    process.env.NEXT_PUBLIC_APP_URL = 'https://post-engineer.test';
    (await import('../oauth/keys')).clearOAuthKeysCache();
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    (await import('../oauth/keys')).clearOAuthKeysCache();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    onUserActivity.mockClear();
  });

  it('notes the activity of a cookie session, as the signed-in app\'s API calls do', async () => {
    cookieSession('user-cookie');
    const result = await requireSupabaseSession();
    expect(result.auth?.userId).toBe('user-cookie');
    expect(onUserActivity).toHaveBeenCalledExactlyOnceWith('user-cookie');
  });

  it('notes the activity of an API key, as stdio MCP and scripts call', async () => {
    vi.spyOn(apiKeysModule, 'resolveApiKey').mockResolvedValue({
      userId: 'user-key',
      keyId: 'key-1',
    });
    await requireSupabaseSession(new Request('http://localhost/api/schedule', { headers: { authorization: `Bearer ${API_KEY}` } }));
    expect(onUserActivity).toHaveBeenCalledExactlyOnceWith('user-key');
  });

  it('notes the activity of an OAuth token, which every remote MCP tool call sends to the app API', async () => {
    const { getOAuthKeys } = await import('../oauth/keys');
    const { mintAccessToken } = await import('../oauth/tokens');
    const token = await mintAccessToken(await getOAuthKeys(), {
      sub: 'user-oauth',
      clientId: 'mcp_client',
      scope: 'mcp:tools',
      resource: getMcpResource(),
    });
    await requireSupabaseSession(new Request('http://localhost/api/schedule', { headers: { authorization: `Bearer ${token}` } }));
    expect(onUserActivity).toHaveBeenCalledExactlyOnceWith('user-oauth');
  });

  it('notes nothing for a request that is not signed in', async () => {
    cookieSession(null);
    const result = await requireSupabaseSession();
    expect(result.auth).toBeNull();
    vi.spyOn(apiKeysModule, 'resolveApiKey').mockResolvedValue(null);
    await requireSupabaseSession(new Request('http://localhost/api/schedule', { headers: { authorization: `Bearer ${API_KEY}` } }));
    expect(onUserActivity).not.toHaveBeenCalled();
  });

  it('does not wait for the hook before answering', async () => {
    cookieSession('user-cookie');
    onUserActivity.mockImplementationOnce(() => new Promise<undefined>(() => undefined));
    await expect(requireSupabaseSession()).resolves.toMatchObject({ error: null });
  });
});
