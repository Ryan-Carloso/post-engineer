import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(() => 'err-id'), warn: vi.fn(() => 'warn-id'), info: vi.fn() },
}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));

import { assertAccessActive, assertMonthlyPostLimit } from '../access';
import { logger } from '@/lib/logger';

const NOW = new Date('2026-11-20T12:00:00.000Z');
const CONTACT = 'https://wa.me/351962248268';
const DISCORD = 'https://discord.gg/ukmCXMCDJ';
const DAY_MS = 24 * 60 * 60 * 1000;

interface FakeOptions {
  upsertError?: { message: string } | null;
  selectError?: { message: string } | null;
  accessUntil?: string;
  subscriptionStatus?: string | null;
  monthlyPosts?: number;
  rpcError?: { message: string } | null;
}

function fakeClient(options: FakeOptions = {}) {
  const upsert = vi.fn(async () => ({ error: options.upsertError ?? null }));
  const eq = vi.fn(() => ({
    single: async () =>
      options.selectError
        ? { data: null, error: options.selectError }
        : {
          data: {
            access_until: options.accessUntil ?? '2026-11-25T12:00:00.000Z',
            subscription_status: options.subscriptionStatus ?? null,
          },
          error: null,
        },
  }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ upsert, select }));
  const rpc = vi.fn(async () =>
    options.rpcError ? { data: null, error: options.rpcError } : { data: options.monthlyPosts ?? 0, error: null },
  );
  return { client: { from, rpc } as unknown as SupabaseClient<Database>, from, upsert, select, eq, rpc };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('SELF_HOSTED', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('assertAccessActive', () => {
  it('lets the action through while the access window is open', async () => {
    const fake = fakeClient({ accessUntil: '2026-11-21T12:00:00.000Z' });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result).toBeNull();
    expect(fake.upsert).toHaveBeenCalledWith({ id: 'user-1' }, { onConflict: 'id', ignoreDuplicates: true });
    expect(fake.select).toHaveBeenCalledWith('access_until,subscription_status');
    expect(fake.eq).toHaveBeenCalledWith('id', 'user-1');
  });

  it.each([8, 15, 30])('lets an admitted beta account through at day %i', async (day) => {
    const fake = fakeClient({ accessUntil: '2099-01-01T00:00:00.000Z', subscriptionStatus: 'beta' });
    const result = await assertAccessActive('user-1', {
      route: 'POST /x',
      supabase: fake.client,
      now: () => new Date(NOW.getTime() + day * DAY_MS),
    });
    expect(result).toBeNull();
  });

  it('lets a paid subscription through well past the window', async () => {
    const fake = fakeClient({ accessUntil: '2027-06-01T00:00:00.000Z', subscriptionStatus: 'active', monthlyPosts: 500 });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result).toBeNull();
    expect(fake.rpc).not.toHaveBeenCalled();
  });

  it('blocks a beta account that reached the 200 monthly cap', async () => {
    const fake = fakeClient({ accessUntil: '2099-01-01T00:00:00.000Z', subscriptionStatus: 'beta', monthlyPosts: 500 });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result?.status).toBe(402);
    const body = (await result?.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ code: 'MONTHLY_POST_LIMIT_REACHED', limit: 200, published: 500 });
    expect(fake.rpc).toHaveBeenCalledWith('monthly_published_posts', { p_user_id: 'user-1' });
  });

  it('answers 402 MONTHLY_POST_LIMIT_REACHED once a beta account reaches a configured cap', async () => {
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

  it('lets a beta account through under a configured cap', async () => {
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
      { userId: 'user-1' },
    );
  });

  it('answers 402 BETA_ACCESS_REQUIRED with the Discord link for an account that has not joined the beta', async () => {
    const fake = fakeClient({ accessUntil: '2026-11-20T12:00:00.000Z' });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result?.status).toBe(402);
    const body = (await result?.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      success: false,
      code: 'BETA_ACCESS_REQUIRED',
      contactUrl: DISCORD,
      accessEndedAt: '2026-11-20T12:00:00.000Z',
      reason: 'beta',
    });
    expect(body.code).not.toBe('TRIAL_EXPIRED');
    expect(String(body.error)).toContain(DISCORD);
  });

  it('answers 402 BETA_ACCESS_REQUIRED when a beta admission was revoked', async () => {
    const fake = fakeClient({ accessUntil: '2026-11-20T12:00:00.000Z', subscriptionStatus: 'beta' });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result?.status).toBe(402);
    const body = (await result?.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ code: 'BETA_ACCESS_REQUIRED', contactUrl: DISCORD, reason: 'beta' });
  });

  it('answers 402 SUBSCRIPTION_INACTIVE when a cancelled subscription lapses', async () => {
    const fake = fakeClient({ accessUntil: '2026-11-20T12:00:00.000Z', subscriptionStatus: 'canceled' });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result?.status).toBe(402);
    const body = (await result?.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      success: false,
      code: 'SUBSCRIPTION_INACTIVE',
      contactUrl: CONTACT,
      accessEndedAt: '2026-11-20T12:00:00.000Z',
      reason: 'none',
    });
  });

  it('blocks with a 500 when the profile cannot be created', async () => {
    const fake = fakeClient({ upsertError: { message: 'upsert down' } });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result?.status).toBe(500);
    expect(fake.select).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      '[access] could not read the access window; blocking the action',
      expect.objectContaining({ message: 'access profile upsert failed: upsert down' }),
      { userId: 'user-1' },
    );
  });

  it('skips the beta gate and the monthly cap when SELF_HOSTED is exactly true', async () => {
    vi.stubEnv('SELF_HOSTED', 'true');
    const fake = fakeClient({
      accessUntil: '2026-11-20T12:00:00.000Z',
      subscriptionStatus: 'beta',
      monthlyPosts: 500,
    });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result).toBeNull();
    expect(fake.upsert).toHaveBeenCalledWith({ id: 'user-1' }, { onConflict: 'id', ignoreDuplicates: true });
    expect(fake.rpc).not.toHaveBeenCalled();
  });

  it('blocks a self-hosted action when the profile row cannot be created', async () => {
    vi.stubEnv('SELF_HOSTED', 'true');
    const fake = fakeClient({ upsertError: { message: 'upsert down' } });
    const result = await assertAccessActive('user-1', { route: 'POST /x', supabase: fake.client, now: () => NOW });
    expect(result?.status).toBe(500);
  });

  it.each(['TRUE', '1', 'yes', 'true '])('keeps the beta gate when SELF_HOSTED is %j', async (value) => {
    vi.stubEnv('SELF_HOSTED', value);
    const fake = fakeClient({ accessUntil: '2026-11-20T12:00:00.000Z', subscriptionStatus: 'beta' });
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
      { userId: 'user-1' },
    );
  });
});
