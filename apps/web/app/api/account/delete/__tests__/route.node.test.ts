import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  getClaims: vi.fn(),
  getSession: vi.fn(),
  getUser: vi.fn(),
  deleteAccount: vi.fn(),
  service: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getClaims: h.getClaims, getSession: h.getSession, getUser: h.getUser } }),
}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: h.service }));
vi.mock('@/lib/account-deletion/delete-account', () => ({ deleteAccount: h.deleteAccount }));
vi.mock('@/lib/posthog-server', () => ({ getPostHogServer: () => null }));

import { maxDuration, POST } from '../route';
import { RATE_LIMITS } from '@/lib/rate-limit';

const APP = 'https://app.test';
const EMAIL = 'ana@example.com';
const NOW = new Date('2026-12-26T12:00:00.000Z');
const nowSeconds = NOW.getTime() / 1000;

let userNumber = 0;
let userId = '';

function signIn(overrides: Record<string, unknown> = {}): void {
  const claims = { sub: userId, email: EMAIL, amr: [{ method: 'oauth', timestamp: nowSeconds - 60 }], ...overrides };
  h.getClaims.mockResolvedValue({ data: { claims }, error: null });
}

function send(body: unknown = { email: EMAIL, leaveScheduledOnNetworks: false }, headers: Record<string, string | null> = {}) {
  const all = new Headers({ origin: APP, 'content-type': 'application/json' });
  for (const [name, value] of Object.entries(headers)) {
    if (value === null) all.delete(name);
    else all.set(name, value);
  }
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return POST(new Request(`${APP}/api/account/delete`, { method: 'POST', headers: all, body: text }));
}

async function answer(response: Response) {
  const { success, status, code, networks, field } = await response.json();
  return { http: response.status, success, status, code, networks, field };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.stubEnv('NEXT_PUBLIC_APP_URL', `${APP}/`);
  vi.clearAllMocks();
  userNumber += 1;
  userId = `aaaaaaaa-aaaa-4aaa-8aaa-${String(userNumber).padStart(12, '0')}`;
  h.getSession.mockResolvedValue({ data: { session: { access_token: 'jwt' } } });
  h.getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
  h.deleteAccount.mockResolvedValue({ status: 'deleted' });
  signIn();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('POST /api/account/delete', () => {
  it('has time for the whole deletion', () => {
    expect(maxDuration).toBe(300);
  });

  it('deletes the signed-in account, taking the id from the session only', async () => {
    const response = await send({ email: ' ANA@example.com ', leaveScheduledOnNetworks: true });
    expect(await answer(response)).toMatchObject({ http: 200, success: true, status: 'deleted' });
    expect(h.deleteAccount).toHaveBeenCalledExactlyOnceWith(userId, { leaveScheduledOnNetworks: true });
    expect(h.getClaims).toHaveBeenLastCalledWith('jwt');
  });

  it('accepts a sign-in that is exactly 15 minutes old, using the newest one', async () => {
    signIn({ amr: [{ method: 'oauth', timestamp: nowSeconds - 9_000 }, { method: 'otp', timestamp: nowSeconds - 900 }] });
    expect((await send()).status).toBe(200);
  });

  it.each([
    ['an API key', { 'x-api-key': 'pe_key' }, 403, 'BROWSER_SESSION_REQUIRED'],
    ['a bearer token', { authorization: 'Bearer a.b.c' }, 403, 'BROWSER_SESSION_REQUIRED'],
    ['a missing Origin', { origin: null }, 403, 'ORIGIN_NOT_ALLOWED'],
    ['a foreign Origin', { origin: 'https://evil.test' }, 403, 'ORIGIN_NOT_ALLOWED'],
    ['an Origin that only starts like ours', { origin: `${APP}.evil.test` }, 403, 'ORIGIN_NOT_ALLOWED'],
    ['an opaque Origin', { origin: 'null' }, 403, 'ORIGIN_NOT_ALLOWED'],
    ['a form body', { 'content-type': 'text/plain' }, 403, 'ORIGIN_NOT_ALLOWED'],
    ['no content type', { 'content-type': null }, 403, 'ORIGIN_NOT_ALLOWED'],
  ])('refuses %s without touching any data', async (_name, headers, http, code) => {
    expect(await answer(await send(undefined, headers))).toMatchObject({ http, success: false, code });
    expect(h.deleteAccount).not.toHaveBeenCalled();
    expect(h.service).not.toHaveBeenCalled();
  });

  it('refuses a session that was already signed out', async () => {
    h.getUser.mockResolvedValue({ data: { user: null }, error: { name: 'AuthApiError', status: 403 } });
    expect((await send()).status).toBe(401);
    expect(h.deleteAccount).not.toHaveBeenCalled();
  });

  it('refuses a visitor without a session', async () => {
    h.getClaims.mockResolvedValue({ data: null, error: null });
    expect((await send()).status).toBe(401);
    expect(h.deleteAccount).not.toHaveBeenCalled();
  });

  it.each([
    ['another email', { email: 'bia@example.com', leaveScheduledOnNetworks: false }],
    ['no email', { leaveScheduledOnNetworks: false }],
    ['no network choice', { email: EMAIL }],
    ['a user id', { email: EMAIL, leaveScheduledOnNetworks: false, userId: 'someone-else' }],
    ['broken JSON', '{'],
  ])('refuses %s', async (_name, body) => {
    expect(await answer(await send(body))).toMatchObject({ http: 400, code: 'VALIDATION_FAILED', field: 'email' });
    expect(h.deleteAccount).not.toHaveBeenCalled();
    expect(h.service).not.toHaveBeenCalled();
  });

  it('refuses claims that belong to someone else or carry no email', async () => {
    for (const claims of [{ email: '' }, { email: undefined }]) {
      signIn(claims);
      expect((await send()).status).toBe(400);
    }
    signIn({ sub: 'bbbbbbbb-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
    h.getClaims.mockResolvedValueOnce({ data: { claims: { sub: userId } }, error: null });
    expect((await send()).status).toBe(400);
    expect(h.deleteAccount).not.toHaveBeenCalled();
  });

  it.each([
    ['is older than 15 minutes', [{ method: 'oauth', timestamp: nowSeconds - 901 }]],
    ['is missing', undefined],
    ['has no methods', []],
    ['has no timestamp', ['oauth']],
  ])('asks for a new sign-in when the sign-in time %s', async (_name, amr) => {
    signIn({ amr });
    expect(await answer(await send())).toMatchObject({ http: 403, code: 'RECENT_SIGN_IN_REQUIRED' });
    expect(h.deleteAccount).not.toHaveBeenCalled();
    expect(h.service).not.toHaveBeenCalled();
  });

  it('stops after five attempts in a minute', async () => {
    expect(RATE_LIMITS.accountDelete).toEqual({ name: 'account-delete', limit: 5, windowMs: 60_000 });
    for (let attempt = 0; attempt < 5; attempt += 1) expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
    expect(h.deleteAccount).toHaveBeenCalledTimes(5);
  });

  it('answers 202 while the deletion continues', async () => {
    h.deleteAccount.mockResolvedValue({ status: 'in_progress' });
    expect(await answer(await send())).toMatchObject({ http: 202, success: true, status: 'in_progress' });
  });

  it('answers 409 while a post is publishing', async () => {
    h.deleteAccount.mockResolvedValue({ status: 'publishing' });
    expect(await answer(await send())).toMatchObject({ http: 409, code: 'ACCOUNT_DELETE_PUBLISHING' });
  });

  it('answers 409 with the networks that still hold posts', async () => {
    h.deleteAccount.mockResolvedValue({ status: 'scheduled_on_networks', networks: ['YouTube', 'Fanvue'] });
    const response = await send();
    expect((await response.clone().json()).error).toContain('YouTube, Fanvue');
    expect(await answer(response)).toMatchObject({
      http: 409,
      code: 'ACCOUNT_DELETE_SCHEDULED_ON_NETWORKS',
      networks: ['YouTube', 'Fanvue'],
    });
  });

  it('says the deletion is incomplete when a step fails, without the cause', async () => {
    h.deleteAccount.mockRejectedValue(new Error('secret detail'));
    const response = await send();
    expect(await response.clone().text()).not.toContain('secret detail');
    expect(await answer(response)).toMatchObject({ http: 500, success: false, code: 'ACCOUNT_DELETE_INCOMPLETE' });
  });

  it('lets the same signed-in account retry after a partial deletion fails', async () => {
    h.deleteAccount.mockRejectedValueOnce(new Error('step failed halfway'));
    h.deleteAccount.mockResolvedValueOnce({ status: 'deleted' });
    expect(await answer(await send())).toMatchObject({ http: 500, code: 'ACCOUNT_DELETE_INCOMPLETE' });
    expect(await answer(await send())).toMatchObject({ http: 200, success: true, status: 'deleted' });
    expect(h.deleteAccount).toHaveBeenCalledTimes(2);
    expect(h.deleteAccount).toHaveBeenLastCalledWith(userId, { leaveScheduledOnNetworks: false });
  });
});
