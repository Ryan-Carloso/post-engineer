import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cookies: vi.fn(),
  after: vi.fn(),
  getClaims: vi.fn(),
  createServerClient: vi.fn(),
  runUserActivity: vi.fn(async () => undefined),
  warn: vi.fn(),
}));

vi.mock('next/headers', () => ({ cookies: mocks.cookies }));
vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('@supabase/ssr', () => ({ createServerClient: mocks.createServerClient }));
vi.mock('@/lib/dispatch/user-activity', () => ({ runUserActivity: mocks.runUserActivity }));
vi.mock('@/lib/logger', () => ({ logger: { warn: mocks.warn, info: vi.fn(), error: vi.fn() } }));

import { noteSignedInActivity, signedInUserId } from '@/lib/dispatch/activity-layout';

const USER = '00000000-0000-4000-8000-0000000000a1';
const SESSION_COOKIE = { name: 'sb-project-auth-token', value: 'base64-session', path: '/' };

async function runScheduled(): Promise<void> {
  const task = mocks.after.mock.calls.at(-1)?.[0] as (() => Promise<void>) | undefined;
  if (task === undefined) throw new Error('nothing was scheduled');
  await task();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('PUBLISH_DISPATCH', 'wakeup');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  mocks.cookies.mockResolvedValue({ getAll: () => [SESSION_COOKIE] });
  mocks.getClaims.mockResolvedValue({ data: { claims: { sub: USER } }, error: null });
  mocks.createServerClient.mockReturnValue({ auth: { getClaims: mocks.getClaims } });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('noteSignedInActivity', () => {
  it('reads no cookie and schedules nothing in interval mode, so the shell stays static', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'interval');
    await noteSignedInActivity();
    expect(mocks.cookies).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it('only snapshots the cookies during render and resolves the user after the response', async () => {
    await noteSignedInActivity();
    expect(mocks.after).toHaveBeenCalledTimes(1);
    expect(mocks.getClaims).not.toHaveBeenCalled();
    expect(mocks.runUserActivity).not.toHaveBeenCalled();
    await runScheduled();
    expect(mocks.runUserActivity).toHaveBeenCalledWith(USER);
  });

  it('runs nothing for a visitor whose session does not verify', async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: new Error('invalid JWT') });
    await noteSignedInActivity();
    await runScheduled();
    expect(mocks.runUserActivity).not.toHaveBeenCalled();
    expect(mocks.warn).not.toHaveBeenCalled();
  });

  it('logs once and never throws when the work after the response fails', async () => {
    mocks.getClaims.mockRejectedValue(new Error('auth down'));
    await noteSignedInActivity();
    await expect(runScheduled()).resolves.toBeUndefined();
    expect(mocks.warn).toHaveBeenCalledTimes(1);
  });

  it('logs and does not break the render when after() is unavailable', async () => {
    mocks.after.mockImplementation(() => {
      throw new Error('after() outside a request');
    });
    await expect(noteSignedInActivity()).resolves.toBeUndefined();
    expect(mocks.warn).toHaveBeenCalledTimes(1);
  });
});

describe('signedInUserId', () => {
  it('verifies the session from the cookie snapshot and never writes a cookie', async () => {
    expect(await signedInUserId([SESSION_COOKIE])).toBe(USER);
    const options = mocks.createServerClient.mock.calls[0]?.[2] as {
      cookies: { get(name: string): string | undefined; set(): void; remove(): void };
    };
    expect(options.cookies.get(SESSION_COOKIE.name)).toBe('base64-session');
    expect(options.cookies.set()).toBeUndefined();
    expect(options.cookies.remove()).toBeUndefined();
  });

  it('is null without cookies, without a subject, or on an auth error', async () => {
    expect(await signedInUserId([])).toBeNull();
    expect(mocks.createServerClient).not.toHaveBeenCalled();
    mocks.getClaims.mockResolvedValueOnce({ data: { claims: { sub: '' } }, error: null });
    expect(await signedInUserId([SESSION_COOKIE])).toBeNull();
    mocks.getClaims.mockResolvedValueOnce({ data: { claims: { sub: USER } }, error: new Error('expired') });
    expect(await signedInUserId([SESSION_COOKIE])).toBeNull();
  });
});
