import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(() => 'err-id'), warn: vi.fn(() => 'warn-id'), info: vi.fn() },
}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));

import { accessWindowActive, accountExists, assertAccessActive, assertMonthlyPostLimit } from '../access';
import { logger } from '@/lib/logger';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const NOW = new Date('2026-11-20T12:00:00.000Z');
const WHATSAPP_GROUP = 'https://chat.whatsapp.com/IyQlA8LhnQbH3Sno4NI5uG';
const DAY_MS = 24 * 60 * 60 * 1000;

interface FakeOptions {
  upsertError?: { message: string } | null;
  selectError?: { message: string } | null;
  accessUntil?: string;
  profileMissing?: boolean;
  authUser?: { data: { user: { id: string } | null }; error: { message: string; status?: number } | null };
  monthlyPosts?: number;
  rpcError?: { message: string } | null;
}

function fakeClient(options: FakeOptions = {}) {
  let missing = options.profileMissing === true;
  const upsert = vi.fn(async () => {
    if (!options.upsertError) missing = false;
    return { error: options.upsertError ?? null };
  });
  const getUserById = vi.fn(async () => options.authUser ?? { data: { user: { id: 'user-1' } }, error: null });
  const eq = vi.fn(() => ({
    maybeSingle: async () =>
      options.selectError || missing
        ? { data: null, error: options.selectError ?? null }
        : { data: { access_until: options.accessUntil ?? '2026-11-25T12:00:00.000Z' }, error: null },
  }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ upsert, select }));
  const rpc = vi.fn(async () =>
    options.rpcError ? { data: null, error: options.rpcError } : { data: options.monthlyPosts ?? 0, error: null },
  );
  return { client: { from, rpc, auth: { admin: { getUserById } } } as unknown as SupabaseClient<Database>, from, upsert, select, eq, rpc, getUserById };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('SELF_HOSTED', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('accountExists', () => {
  const check = (options: FakeOptions) => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue(fakeClient(options).client);
    return accountExists('user-1');
  };

  it('knows an account with and without a profile', async () => {
    await expect(check({})).resolves.toBe(true);
    await expect(check({ profileMissing: true })).resolves.toBe(true);
  });

  it('answers false for a deleted account', async () => {
    const authUser = { data: { user: null }, error: { message: 'User not found', status: 404 } };
    await expect(check({ profileMissing: true, authUser })).resolves.toBe(false);
  });

  it('does not take a failed lookup for a deleted account', async () => {
    await expect(check({ selectError: { message: 'down' } })).rejects.toThrow('access lookup failed: down');
  });
});

describe('accessWindowActive', () => {
  const check = (options: FakeOptions, now: string) => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue(fakeClient(options).client);
    return accessWindowActive('user-1', new Date(now));
  };
  const accessUntil = '2026-11-25T12:00:00.000Z';

  it('answers from the access window of the user', async () => {
    await expect(check({ accessUntil }, '2026-11-25T11:59:00.000Z')).resolves.toBe(true);
    await expect(check({ accessUntil }, '2026-11-25T12:01:00.000Z')).resolves.toBe(false);
  });

  it('is always active on a self-hosted install, and never for a deleted account', async () => {
    const authUser = { data: { user: null }, error: { message: 'User not found', status: 404 } };
    await expect(check({ profileMissing: true, authUser }, '2026-11-25T11:59:00.000Z')).resolves.toBe(false);
    vi.stubEnv('SELF_HOSTED', 'true');
    await expect(check({ accessUntil }, '2026-11-25T12:01:00.000Z')).resolves.toBe(true);
  });

  it('does not take a failed lookup for an ended access', async () => {
    await expect(check({ selectError: { message: 'down' } }, '2026-11-25T11:59:00.000Z')).rejects.toThrow('down');
  });
});

describe('assertAccessActive', () => {
  it('lets the action through while the access window is open', async () => {
    const fake = fakeClient({ accessUntil: '2026-11-21T12:00:00.000Z' });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result).toBeNull();
    expect(fake.from).toHaveBeenCalledTimes(1);
    expect(fake.upsert).not.toHaveBeenCalled();
    expect(fake.getUserById).not.toHaveBeenCalled();
    expect(fake.select).toHaveBeenCalledWith('access_until');
    expect(fake.eq).toHaveBeenCalledWith('id', 'user-1');
  });

  it('creates the missing profile of an existing user', async () => {
    const fake = fakeClient({ profileMissing: true });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result).toBeNull();
    expect(fake.getUserById).toHaveBeenCalledExactlyOnceWith('user-1');
    expect(fake.upsert).toHaveBeenCalledWith({ id: 'user-1' }, { onConflict: 'id', ignoreDuplicates: true });
  });

  it.each([
    ['a deleted user', 401, { data: { user: null }, error: { message: 'User not found', status: 404 } }],
    ['an empty answer', 401, { data: { user: null }, error: null }],
    ['a failed lookup', 500, { data: { user: null }, error: { message: 'auth down', status: 503 } }],
  ])('creates no profile for %s', async (_name, status, authUser) => {
    for (const selfHosted of ['', 'true']) {
      vi.stubEnv('SELF_HOSTED', selfHosted);
      const fake = fakeClient({ profileMissing: true, authUser });
      const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
      expect(result?.status).toBe(status);
      expect(fake.upsert).not.toHaveBeenCalled();
    }
  });

  it.each([8, 15, 30])('lets an admitted account through at day %i', async (day) => {
    const fake = fakeClient({ accessUntil: '2099-01-01T00:00:00.000Z' });
    const result = await assertAccessActive('user-1', {
      route: 'POST /x',
      supabase: fake.client,
      now: () => new Date(NOW.getTime() + day * DAY_MS),
    });
    expect(result).toBeNull();
  });

  it('blocks an account that reached the 1000 monthly cap', async () => {
    const fake = fakeClient({ accessUntil: '2099-01-01T00:00:00.000Z', monthlyPosts: 1200 });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result?.status).toBe(402);
    const body = (await result?.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ code: 'MONTHLY_POST_LIMIT_REACHED', limit: 1000, published: 1200 });
    expect(fake.rpc).toHaveBeenCalledWith('monthly_published_posts', { p_user_id: 'user-1' });
  });

  it('answers 402 MONTHLY_POST_LIMIT_REACHED once an account reaches a configured cap', async () => {
    const fake = fakeClient({ monthlyPosts: 200 });
    const result = await assertMonthlyPostLimit(fake.client, 'user-1', 'POST /x', 200, NOW);
    expect(result?.status).toBe(402);
    const body = (await result?.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      success: false,
      code: 'MONTHLY_POST_LIMIT_REACHED',
      error: 'This account published its 200 beta posts for this month. Publishing reopens on the first day of next month (UTC).',
      limit: 200,
      published: 200,
      resetsAt: '2026-12-01T00:00:00.000Z',
    });
  });

  it('lets an account through under a configured cap', async () => {
    const fake = fakeClient({ monthlyPosts: 199 });
    const result = await assertMonthlyPostLimit(fake.client, 'user-1', 'POST /x', 200, NOW);
    expect(result).toBeNull();
    expect(fake.rpc).toHaveBeenCalledWith('monthly_published_posts', { p_user_id: 'user-1' });
  });

  it('blocks with a 500 when the month post count cannot be read', async () => {
    const fake = fakeClient({ rpcError: { message: 'rpc down' } });
    const result = await assertMonthlyPostLimit(fake.client, 'user-1', 'POST /x', 200, NOW);
    expect(result?.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      '[access] could not count the posts of this month; blocking the action',
      expect.objectContaining({ message: 'monthly post count failed: rpc down' }),
      { user_id: 'user-1' },
    );
  });

  it('answers 402 BETA_ACCESS_REQUIRED with the WhatsApp group link for an account with no active access window', async () => {
    const fake = fakeClient({ accessUntil: '2026-11-20T12:00:00.000Z' });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result?.status).toBe(402);
    const body = (await result?.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      success: false,
      code: 'BETA_ACCESS_REQUIRED',
      contactUrl: WHATSAPP_GROUP,
      accessEndedAt: '2026-11-20T12:00:00.000Z',
    });
    expect(String(body.error)).toContain(WHATSAPP_GROUP);
  });

  it('blocks with a 500 when the profile cannot be created', async () => {
    const fake = fakeClient({ profileMissing: true, upsertError: { message: 'upsert down' } });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result?.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      '[access] could not read the access window; blocking the action',
      expect.objectContaining({ message: 'access profile upsert failed: upsert down' }),
      { user_id: 'user-1' },
    );
  });

  it('skips the beta gate and the monthly cap when SELF_HOSTED is exactly true', async () => {
    vi.stubEnv('SELF_HOSTED', 'true');
    const fake = fakeClient({ profileMissing: true, accessUntil: '2026-11-20T12:00:00.000Z', monthlyPosts: 500 });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result).toBeNull();
    expect(fake.upsert).toHaveBeenCalledWith({ id: 'user-1' }, { onConflict: 'id', ignoreDuplicates: true });
    expect(fake.rpc).not.toHaveBeenCalled();
  });

  it('blocks a self-hosted action when the profile row cannot be created', async () => {
    vi.stubEnv('SELF_HOSTED', 'true');
    const fake = fakeClient({ profileMissing: true, upsertError: { message: 'upsert down' } });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result?.status).toBe(500);
  });

  it.each(['TRUE', '1', 'yes', 'true '])('keeps the beta gate when SELF_HOSTED is %j', async (value) => {
    vi.stubEnv('SELF_HOSTED', value);
    const fake = fakeClient({ accessUntil: '2026-11-20T12:00:00.000Z' });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result?.status).toBe(402);
  });

  it('blocks with a 500 when the access window cannot be read', async () => {
    const fake = fakeClient({ selectError: { message: 'select down' } });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result?.status).toBe(500);
    const body = (await result?.json()) as Record<string, unknown>;
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(logger.error).toHaveBeenCalledWith(
      '[access] could not read the access window; blocking the action',
      expect.objectContaining({ message: 'access lookup failed: select down' }),
      { user_id: 'user-1' },
    );
  });
});
