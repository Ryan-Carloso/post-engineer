import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { MAX_IMAGE_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/videos';
import { accountPublishLimitsOf, loadAccountPublishLimits } from '@/lib/publisher/account-limits';
import { loadPlanAccountLimits } from '@/lib/publisher/plan';
import { emptyAccountIds, makeSchedule } from './helpers';

const DEFAULTS = {
  maxTextChars: null,
  maxImageBytes: MAX_IMAGE_UPLOAD_BYTES,
  maxVideoBytes: MAX_VIDEO_UPLOAD_BYTES,
};

function clientWithRows(
  rowsByProvider: Record<string, unknown[]>,
  error: { message: string } | null = null,
): { client: SupabaseClient; calls: Array<{ table: string; column?: string; value?: unknown }> } {
  const calls: Array<{ table: string; column?: string; value?: unknown }> = [];
  let filteredProvider = '';
  const chain = {
    select(columns: string) {
      calls.push({ table: 'select', value: columns });
      return chain;
    },
    eq(column: string, value: unknown) {
      calls.push({ table: 'eq', column, value });
      if (column === 'provider') filteredProvider = String(value);
      return chain;
    },
    async in(column: string, values: unknown) {
      calls.push({ table: 'in', column, value: values });
      const rows = rowsByProvider[filteredProvider];
      return { data: rows === undefined ? [] : rows, error };
    },
  };
  const client = {
    from(table: string) {
      calls.push({ table });
      return chain;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe('accountPublishLimitsOf', () => {
  it('returns the product defaults for missing or malformed metadata', () => {
    expect(accountPublishLimitsOf(null)).toEqual(DEFAULTS);
    expect(accountPublishLimitsOf({ publishLimits: 'bad' })).toEqual(DEFAULTS);
    expect(accountPublishLimitsOf({ publishLimits: { maxTextChars: -1, maxImageBytes: -1, maxVideoBytes: 1.5 } })).toEqual(DEFAULTS);
  });

  it('preserves a stored zero limit as the most restrictive value', () => {
    expect(
      accountPublishLimitsOf({ publishLimits: { maxTextChars: 0, maxImageBytes: 0, maxVideoBytes: 0 } }),
    ).toEqual({ maxTextChars: 0, maxImageBytes: 0, maxVideoBytes: 0 });
  });

  it('caps account limits at the product limits', () => {
    expect(
      accountPublishLimitsOf({
        publishLimits: {
          maxTextChars: 280,
          maxImageBytes: MAX_IMAGE_UPLOAD_BYTES * 2,
          maxVideoBytes: 1024,
        },
      }),
    ).toEqual({
      maxTextChars: 280,
      maxImageBytes: MAX_IMAGE_UPLOAD_BYTES,
      maxVideoBytes: 1024,
    });
  });
});

describe('loadAccountPublishLimits', () => {
  it('loads each account limit and falls back to defaults for missing rows', async () => {
    const { client } = clientWithRows({
      instagram: [
        {
          provider_account_id: 'ig-1',
          account_metadata: { publishLimits: { maxTextChars: 100, maxImageBytes: 2_000, maxVideoBytes: 9_000_000 } },
        },
      ],
    });
    const result = await loadAccountPublishLimits({
      supabase: client,
      userId: 'user-1',
      provider: 'instagram',
      accountIds: ['ig-1', 'ig-2', 'ig-1', ' '],
    });
    expect(result).toEqual({
      'ig-1': { maxTextChars: 100, maxImageBytes: 2_000, maxVideoBytes: 9_000_000 },
      'ig-2': DEFAULTS,
    });
  });

  it('returns an empty map without querying when no account id is usable', async () => {
    const { client, calls } = clientWithRows({});
    expect(
      await loadAccountPublishLimits({ supabase: client, userId: 'user-1', provider: 'instagram', accountIds: ['', ' '] }),
    ).toEqual({});
    expect(calls).toEqual([]);
  });

  it('throws with the provider name when the query fails', async () => {
    const { client } = clientWithRows({}, { message: 'boom' });
    await expect(
      loadAccountPublishLimits({ supabase: client, userId: 'user-1', provider: 'instagram', accountIds: ['ig-1'] }),
    ).rejects.toThrow('Failed to load instagram account limits: boom');
  });
});

describe('loadPlanAccountLimits', () => {
  it('keys the combined map by provider and account id so shared ids do not collide', async () => {
    const { client } = clientWithRows({
      instagram: [{ provider_account_id: 'shared', account_metadata: { publishLimits: { maxTextChars: 100 } } }],
      tumblr: [{ provider_account_id: 'shared', account_metadata: { publishLimits: { maxTextChars: 5 } } }],
    });
    const schedule = makeSchedule({
      providers: ['instagram', 'tumblr'],
      accountIds: { ...emptyAccountIds(), instagram: ['shared'], tumblr: ['shared'] },
    });
    const limits = await loadPlanAccountLimits(client, 'user-1', schedule);
    expect(limits['instagram:shared']?.maxTextChars).toBe(100);
    expect(limits['tumblr:shared']?.maxTextChars).toBe(5);
    expect(Object.keys(limits)).toHaveLength(2);
  });

  type QueryResult = { data: unknown[] | null; error: { message: string } | null };

  function deferredClient(): { client: SupabaseClient; pending: Map<string, (result: QueryResult) => void> } {
    const pending = new Map<string, (result: QueryResult) => void>();
    const from = () => {
      let provider = '';
      const chain = {
        select: () => chain,
        eq(column: string, value: string) {
          if (column === 'provider') provider = value;
          return chain;
        },
        in: () => new Promise<QueryResult>((resolve) => pending.set(provider, resolve)),
      };
      return chain;
    };
    return { client: { from } as unknown as SupabaseClient, pending };
  }

  const twoProviders = makeSchedule({
    providers: ['instagram', 'tumblr'],
    accountIds: { ...emptyAccountIds(), instagram: ['ig-1'], tumblr: ['tb-1'] },
  });

  it('starts every provider load before any of them resolves', async () => {
    const { client, pending } = deferredClient();
    const loading = loadPlanAccountLimits(client, 'user-1', twoProviders);
    expect([...pending.keys()]).toEqual(['instagram', 'tumblr']);
    pending.get('tumblr')?.({ data: [], error: null });
    pending.get('instagram')?.({ data: [], error: null });
    expect(await loading).toEqual({ 'instagram:ig-1': DEFAULTS, 'tumblr:tb-1': DEFAULTS });
  });

  it('throws the first provider error in schedule order even when a later one fails first', async () => {
    const { client, pending } = deferredClient();
    const loading = loadPlanAccountLimits(client, 'user-1', twoProviders);
    const rejected = expect(loading).rejects.toThrow('Failed to load instagram account limits: first');
    pending.get('tumblr')?.({ data: null, error: { message: 'second' } });
    await Promise.resolve();
    pending.get('instagram')?.({ data: null, error: { message: 'first' } });
    await rejected;
  });
});
