import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readNativeAccounts } from '../post-detail-native';
import { logger } from '../logger';

vi.mock('../logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

interface Query {
  select: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
}

function supabaseReturning(result: { data: unknown; error: unknown }): { client: SupabaseClient; query: Query } {
  const eq = vi.fn(async () => result);
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { client: { from } as unknown as SupabaseClient, query: { select, eq } };
}

const SCHEDULED_OUTCOME = {
  provider: 'youtube',
  accountId: 'acct-1',
  native: {
    network: 'youtube',
    remoteId: 'vid-1',
    publishAt: '2026-12-11T18:00:00.000Z',
    syncedVersion: 1,
    status: 'scheduled',
  },
};

describe('readNativeAccounts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads no account labels when no outcome is scheduled on a network', async () => {
    const { client } = supabaseReturning({ data: [{ provider_account_id: 'acct-1', account_name: 'Europa' }], error: null });
    expect(await readNativeAccounts(client, 'user-1', [{ provider: 'instagram', accountId: 'ig-1' }])).toEqual([]);
    expect(client.from).not.toHaveBeenCalled();
  });

  it('labels a native account with the name of the connected account', async () => {
    const { client, query } = supabaseReturning({
      data: [
        { provider_account_id: 'acct-1', account_name: '  Europa Na Estrada  ' },
        { provider_account_id: 'acct-2', account_name: null },
      ],
      error: null,
    });
    const accounts = await readNativeAccounts(client, 'user-1', [SCHEDULED_OUTCOME]);
    expect(query.select).toHaveBeenCalledWith('provider_account_id, account_name');
    expect(query.eq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ accountId: 'acct-1', accountLabel: 'Europa Na Estrada', status: 'scheduled' });
  });

  it('falls back to the account id when the account has no name', async () => {
    const { client } = supabaseReturning({ data: [], error: null });
    const accounts = await readNativeAccounts(client, 'user-1', [SCHEDULED_OUTCOME]);
    expect(accounts[0]?.accountLabel).toBe('acct-1');
  });

  it('keeps the post readable when the account lookup fails', async () => {
    const { client } = supabaseReturning({ data: null, error: { code: 'PGRST000', message: 'down' } });
    const accounts = await readNativeAccounts(client, 'user-1', [SCHEDULED_OUTCOME]);
    expect(accounts[0]?.accountLabel).toBe('acct-1');
    expect(logger.warn).toHaveBeenCalledWith('[post-detail] native account labels unavailable', { code: 'PGRST000' });
  });

  it('keeps the post readable when the account query throws', async () => {
    const from = vi.fn(() => ({
      select: () => ({
        eq: async () => {
          throw new Error('connection reset');
        },
      }),
    }));
    const accounts = await readNativeAccounts({ from } as unknown as SupabaseClient, 'user-1', [SCHEDULED_OUTCOME]);
    expect(accounts[0]?.accountLabel).toBe('acct-1');
    expect(logger.warn).toHaveBeenCalledWith('[post-detail] native account lookup failed', { reason: 'Error' });
  });

  it('ignores a lookup that answers with something other than rows', async () => {
    const { client } = supabaseReturning({ data: { rows: 1 }, error: null });
    expect((await readNativeAccounts(client, 'user-1', [SCHEDULED_OUTCOME]))[0]?.accountLabel).toBe('acct-1');
  });
});
