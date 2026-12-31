import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { claimDirectPublish } from '@/lib/upload/publish-ledger-direct';

const ACCOUNTS = [
  { provider: 'youtube' as const, accountId: 'UC1' },
  { provider: 'instagram' as const, accountId: 'ig-1' },
];

function client(answer: unknown) {
  const rpc = vi.fn(async (fn: string, _args: Record<string, unknown>) =>
    fn === 'claim_direct_publish' ? { data: answer, error: null } : { data: true, error: null });
  return { rpc, supabase: { rpc } as never };
}

function released(rpc: ReturnType<typeof client>['rpc']): unknown[] {
  return rpc.mock.calls.filter(([fn]) => fn === 'record_publish_ledger').map(([, args]) => [args.p_key, args.p_status]);
}

describe('claimDirectPublish', () => {
  beforeEach(() => vi.clearAllMocks());

  it('claims every account in one call and hands out each claim', async () => {
    const { rpc, supabase } = client({ outcome: 'claimed', claims: [{ outcome: 'claimed' }, { outcome: 'in_progress' }] });

    const claims = await claimDirectPublish(supabase, 'direct:existing:s1', 'user-1', ACCOUNTS, 1000);

    expect(rpc).toHaveBeenCalledTimes(1);
    if (claims.outcome !== 'claimed') throw new Error('expected claims');
    expect(claims.claimOf(ACCOUNTS[0]!)).toMatchObject({ outcome: 'claimed', claimToken: expect.any(String) });
    expect(claims.claimOf(ACCOUNTS[1]!)).toMatchObject({ outcome: 'in_progress', claimToken: null });
    await claims.release();
    expect(released(rpc)).toEqual([['publish:direct:existing:s1:youtube:UC1', 'failed']]);
  });

  it('releases what it claimed when a recorded result cannot be read', async () => {
    const { rpc, supabase } = client({ outcome: 'claimed', claims: [{ outcome: 'claimed' }, { outcome: 'published', result: null }] });

    await expect(claimDirectPublish(supabase, 'direct:existing:s1', 'user-1', ACCOUNTS, 1000)).rejects.toThrow('malformed');

    expect(released(rpc)).toEqual([['publish:direct:existing:s1:youtube:UC1', 'failed']]);
  });

  it('reports the limit with the posts already used', async () => {
    const { supabase } = client({ outcome: 'monthly_limit_reached', monthly_published_posts: 1003 });

    await expect(claimDirectPublish(supabase, 'direct:existing:s1', 'user-1', ACCOUNTS, 1000)).resolves.toEqual({
      outcome: 'monthly_limit_reached', limit: 1000, published: 1003,
    });
  });
});
