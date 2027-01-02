import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-error-reporting', () => ({
  resolveReportingUserId: vi.fn(),
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), generateLogId: () => 'log-1' } }));
vi.mock('@/lib/account-profile-telemetry', () => ({ reportProfileFetched: vi.fn(), reportProfileFetchFailed: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({})) }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn(async () => ({})) }));
vi.mock('@/lib/oauth/session-user', () => ({ sessionUserId: vi.fn(async () => 'user-1') }));
vi.mock('@/lib/oauth-connect', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/oauth-connect')>()),
  resolveOAuthCallbackAuth: vi.fn(async () => ({
    ok: true,
    userId: 'user-1',
    viaMcp: false,
    redirectUri: 'https://app.example/cb',
    codeVerifier: 'verifier',
  })),
}));

import { GET as blogger } from '@/app/api/blogger-connect/callback/route';
import { GET as facebook } from '@/app/api/facebook-auth/callback/route';
import { GET as fanvue } from '@/app/api/fanvue-auth/callback/route';
import { GET as google } from '@/app/api/google-oauth/callback/route';
import { GET as instagram } from '@/app/api/instagram-auth/callback/route';
import { GET as kick } from '@/app/api/kick-auth/callback/route';
import { GET as linkedin } from '@/app/api/linkedin-auth/callback/route';
import { GET as pinterest } from '@/app/api/pinterest-auth/callback/route';
import { GET as threads } from '@/app/api/threads-auth/callback/route';
import { GET as tumblr } from '@/app/api/tumblr-connect/callback/route';
import { resolveOAuthCallbackAuth } from '@/lib/oauth-connect';

const LIMIT = 30;

const CALLBACKS = [
  { provider: 'blogger', get: blogger },
  { provider: 'facebook', get: facebook },
  { provider: 'fanvue', get: fanvue },
  { provider: 'youtube', get: google },
  { provider: 'instagram', get: instagram },
  { provider: 'kick', get: kick },
  { provider: 'linkedin', get: linkedin },
  { provider: 'pinterest', get: pinterest },
  { provider: 'threads', get: threads },
  { provider: 'tumblr', get: tumblr },
];

function callback(ip: string, query = 'code=c&state=s'): NextRequest {
  return new NextRequest(`https://app.example/callback?${query}`, { headers: { 'x-vercel-forwarded-for': ip } });
}

describe('the limit of the callbacks that finish a social connection', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VERCEL', '1');
    fetchMock.mockRejectedValue(new Error('no network'));
    vi.stubGlobal('fetch', fetchMock);
  });

  it.each(CALLBACKS)('$provider answers 429 above the limit without a call to the provider', async ({ provider, get }) => {
    const ip = `10.1.0.${CALLBACKS.findIndex((item) => item.provider === provider) + 1}`;
    for (let call = 0; call < LIMIT; call += 1) {
      const denied = await get(callback(ip, 'error=access_denied&state=s'));
      expect(denied.status).toBe(200);
    }
    vi.mocked(resolveOAuthCallbackAuth).mockClear();
    fetchMock.mockClear();

    const limited = await get(callback(ip));

    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(resolveOAuthCallbackAuth).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    const page = await limited.text();
    expect(page).toContain(`"type":"${provider}-oauth-error"`);
    expect(page).toContain('Too many connection attempts');
  });

  it('counts the callbacks of every network together', async () => {
    for (let call = 0; call < LIMIT; call += 1) {
      await CALLBACKS[call % CALLBACKS.length]?.get(callback('10.1.1.1', 'error=access_denied&state=s'));
    }
    expect((await kick(callback('10.1.1.1'))).status).toBe(429);
  });

  it('does not limit another address', async () => {
    for (let call = 0; call <= LIMIT; call += 1) await kick(callback('10.1.2.1', 'error=access_denied&state=s'));
    expect((await kick(callback('10.1.2.2', 'error=access_denied&state=s'))).status).toBe(200);
  });
});
