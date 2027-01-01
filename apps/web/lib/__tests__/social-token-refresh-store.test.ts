import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';

vi.mock('@/lib/token-crypto', () => ({
  encryptTokens: vi.fn((payload: unknown) => `encrypted.${JSON.stringify(payload)}`),
  decryptTokens: vi.fn((encrypted: string) => {
    if (!encrypted.startsWith('encrypted.')) throw new Error('Invalid encrypted token format or version');
    return JSON.parse(encrypted.replace('encrypted.', ''));
  }),
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn() },
}));

import { createTokenRefreshStore } from '@/lib/social-token-refresh-store';
import { logger } from '@/lib/logger';
import type { TokenRefreshCandidate } from '@/lib/social-token-refresh';

interface Calls {
  [method: string]: unknown[][];
}

function builder(result: { data: unknown; error: unknown } | Array<{ data: unknown; error: unknown }>) {
  const calls: Calls = {};
  const queue = Array.isArray(result) ? [...result] : [result, { data: [], error: null }];
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'in', 'or', 'lt', 'gt', 'is', 'range', 'order', 'limit', 'update', 'eq', 'not']) {
    chain[method] = (...args: unknown[]) => {
      (calls[method] ??= []).push(args);
      return chain;
    };
  }
  chain.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
    Promise.resolve(queue.length > 1 ? queue.shift() : queue[0]).then(resolve, reject);
  return { chain, calls };
}

function client(chain: Record<string, unknown>) {
  const from = vi.fn(() => chain);
  return { supabase: { from } as unknown as SupabaseClient<Database>, from };
}

const before = new Date('2026-11-27T12:00:00Z');

const row = {
  id: 'row-1',
  user_id: 'u1',
  provider: 'instagram',
  provider_account_id: 'ig-1',
  encrypted_tokens: `encrypted.${JSON.stringify({ access_token: 'tok', expiry_date: 1 })}`,
  updated_at: '2026-09-18T12:00:00.123456+00:00',
};

beforeEach(() => {
  vi.mocked(logger.error).mockClear();
});

describe('createTokenRefreshStore.listExpiring', () => {
  it('reads only the given providers expiring inside the window, expired and null-expiry included', async () => {
    const { chain, calls } = builder({ data: [row], error: null });
    const { supabase, from } = client(chain);

    const result = await createTokenRefreshStore(supabase).listExpiring(['instagram', 'threads'], null, before, 51);

    expect(from).toHaveBeenCalledWith('social_accounts');
    expect(calls.in).toEqual([
      ['provider', ['instagram', 'threads']],
      ['provider', ['instagram', 'threads']],
    ]);
    expect(calls.lt).toEqual([['token_expires_at', before.toISOString()]]);
    expect(calls.is).toEqual([['token_expires_at', null]]);
    expect(calls.order).toEqual([
      ['token_expires_at', { ascending: true }],
      ['id', { ascending: true }],
      ['id', { ascending: true }],
    ]);
    expect(calls.limit).toEqual([[51]]);
    expect(calls.range).toEqual([[0, 50]]);
    expect(result).toEqual([
      {
        id: 'row-1',
        userId: 'u1',
        provider: 'instagram',
        providerAccountId: 'ig-1',
        tokens: { access_token: 'tok', expiry_date: 1 },
        updatedAt: row.updated_at,
      },
    ]);
  });

  it('leaves accounts that need a reconnect and skipped users out of the batch', async () => {
    const { chain, calls } = builder({ data: [], error: null });
    const { supabase } = client(chain);

    await createTokenRefreshStore(supabase).listExpiring(['instagram'], null, before, 51, undefined, ['u1', 'u2']);

    expect(calls.eq).toEqual([['needs_reconnect', false], ['needs_reconnect', false]]);
    expect(calls.not).toEqual([['user_id', 'in', '(u1,u2)'], ['user_id', 'in', '(u1,u2)']]);
  });

  it('still reads one asked account that needs a reconnect', async () => {
    const { chain, calls } = builder({ data: [row], error: null });
    const { supabase } = client(chain);

    await createTokenRefreshStore(supabase).listExpiring(['instagram'], null, before, 1, 'row-1');

    expect(calls.eq).toEqual([['id', 'row-1'], ['id', 'row-1']]);
  });

  it('pages past Facebook rows with no expiry, with or without a refresh credential, so they never consume the batch limit', async () => {
    const armed = (id: string) => ({
      id,
      user_id: 'u1',
      provider: 'facebook',
      provider_account_id: `page-${id}`,
      encrypted_tokens: `encrypted.${JSON.stringify({ access_token: 'page', refresh_token: 'user' })}`,
      token_expires_at: null,
      updated_at: row.updated_at,
    });
    const legacyPage = { ...armed('row-c'), encrypted_tokens: `encrypted.${JSON.stringify({ access_token: 'legacy-page' })}` };
    const legacy = {
      id: 'row-legacy',
      user_id: 'u1',
      provider: 'instagram',
      provider_account_id: 'ig-legacy',
      encrypted_tokens: `encrypted.${JSON.stringify({ access_token: 'legacy-ig' })}`,
      token_expires_at: null,
      updated_at: row.updated_at,
    };
    const expiring = { ...row, id: 'row-expiring', token_expires_at: '2026-11-20T12:00:00Z' };
    const { chain, calls } = builder([
      { data: [expiring], error: null },
      { data: [armed('row-a'), legacyPage], error: null },
      { data: [legacy], error: null },
    ]);
    const { supabase } = client(chain);

    const result = await createTokenRefreshStore(supabase).listExpiring(['facebook', 'instagram'], null, before, 2);

    expect(result.map((candidate) => candidate.id)).toEqual(['row-legacy', 'row-expiring']);
    expect(calls.range).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });

  it('keeps the bounded range when an after bound is given, null-expiry excluded', async () => {
    const { chain, calls } = builder({ data: [row], error: null });
    const { supabase } = client(chain);
    const after = new Date('2026-11-01T12:00:00Z');

    await createTokenRefreshStore(supabase).listExpiring(['instagram'], after, before, 51);

    expect(calls.lt).toEqual([['token_expires_at', before.toISOString()]]);
    expect(calls.gt).toEqual([['token_expires_at', after.toISOString()]]);
    expect(calls.or).toBeUndefined();
  });

  it('skips and logs a row whose token cannot be decrypted, keeping the others', async () => {
    const broken = { ...row, id: 'row-0', provider_account_id: 'ig-0', encrypted_tokens: 'garbage' };
    const { chain } = builder({ data: [broken, row], error: null });
    const { supabase } = client(chain);

    const result = await createTokenRefreshStore(supabase).listExpiring(['instagram'], null, before, 51);

    expect(result.map((c) => c.id)).toEqual(['row-1']);
    expect(logger.error).toHaveBeenCalledWith(
      '[token-refresh] stored token could not be decrypted',
      expect.any(Error),
      { provider: 'instagram', account_id: 'ig-0' },
    );
  });

  it('drops a row of a provider outside the requested list', async () => {
    const { chain } = builder({ data: [{ ...row, provider: 'youtube' }], error: null });
    const { supabase } = client(chain);

    const result = await createTokenRefreshStore(supabase).listExpiring(['instagram'], null, before, 51);

    expect(result).toEqual([]);
  });

  it('returns no candidates when the query answers null data', async () => {
    const { chain } = builder({ data: null, error: null });
    const { supabase } = client(chain);

    await expect(
      createTokenRefreshStore(supabase).listExpiring(['instagram'], null, before, 51),
    ).resolves.toEqual([]);
  });

  it('throws on a query error instead of reporting nothing due', async () => {
    const { chain } = builder({ data: null, error: { message: 'boom' } });
    const { supabase } = client(chain);

    await expect(
      createTokenRefreshStore(supabase).listExpiring(['instagram'], null, before, 51),
    ).rejects.toThrow('Failed to list expiring social tokens: boom');
  });
});

describe('createTokenRefreshStore.saveRefreshed', () => {
  const candidate: TokenRefreshCandidate = {
    id: 'row-1',
    userId: 'u1',
    provider: 'instagram',
    providerAccountId: 'ig-1',
    tokens: { access_token: 'tok' },
    updatedAt: row.updated_at,
  };
  const expiresAt = new Date('2027-01-16T12:00:00Z');

  it('writes the encrypted token and expiry only to the exact row it read', async () => {
    const { chain, calls } = builder({ data: [{ id: 'row-1' }], error: null });
    const { supabase } = client(chain);

    const result = await createTokenRefreshStore(supabase).saveRefreshed(
      candidate,
      { access_token: 'new', expiry_date: expiresAt.getTime() },
      expiresAt,
    );

    expect(result).toBe('saved');
    const [update] = calls.update[0] as [Record<string, unknown>];
    expect(update.encrypted_tokens).toBe(`encrypted.${JSON.stringify({ access_token: 'new', expiry_date: expiresAt.getTime() })}`);
    expect(update.token_expires_at).toBe(expiresAt.toISOString());
    expect(typeof update.updated_at).toBe('string');
    expect(calls.eq).toEqual([
      ['id', 'row-1'],
      ['user_id', 'u1'],
      ['updated_at', row.updated_at],
    ]);
    expect(calls.select).toEqual([['id']]);
  });

  it('writes a null token_expires_at for a token that never expires', async () => {
    const { chain, calls } = builder({ data: [{ id: 'row-1' }], error: null });
    const { supabase } = client(chain);

    const result = await createTokenRefreshStore(supabase).saveRefreshed(
      candidate,
      { access_token: 'new' },
      null,
    );

    expect(result).toBe('saved');
    const [update] = calls.update[0] as [Record<string, unknown>];
    expect(update.token_expires_at).toBeNull();
  });

  it('returns row_changed when the row was reconnected or deleted during the run', async () => {
    const { chain } = builder({ data: [], error: null });
    const { supabase } = client(chain);

    const result = await createTokenRefreshStore(supabase).saveRefreshed(candidate, { access_token: 'new' }, expiresAt);

    expect(result).toBe('row_changed');
  });

  it('returns row_changed when the update answers null data', async () => {
    const { chain } = builder({ data: null, error: null });
    const { supabase } = client(chain);

    const result = await createTokenRefreshStore(supabase).saveRefreshed(candidate, { access_token: 'new' }, expiresAt);

    expect(result).toBe('row_changed');
  });

  it('throws on an update error', async () => {
    const { chain } = builder({ data: null, error: { message: 'denied' } });
    const { supabase } = client(chain);

    await expect(
      createTokenRefreshStore(supabase).saveRefreshed(candidate, { access_token: 'new' }, expiresAt),
    ).rejects.toThrow('Failed to save refreshed social token: denied');
  });
});
