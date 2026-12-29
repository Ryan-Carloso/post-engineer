import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));

import { readAttentionMutes } from '../attention-mutes-read';
import { logger } from '@/lib/logger';

type Result = { data: unknown; error: unknown };

function client(mutes: Result, accounts: Result = { data: [], error: null }) {
  const from = vi.fn((table: string) => {
    const result = table === 'attention_mutes' ? mutes : accounts;
    const chain = { select: () => chain, eq: () => chain, in: () => chain, then: (resolve: (value: Result) => void) => resolve(result) };
    return chain;
  });
  return { from };
}

const ROW = { provider: '3speak', account_id: 'hive-1', code: 'rc_quota' };
const read = (fake: ReturnType<typeof client>) => readAttentionMutes(fake as never, 'user-1');

describe('readAttentionMutes', () => {
  beforeEach(() => vi.clearAllMocks());

  it('names the account of each mute and skips codes that cannot be muted', async () => {
    const fake = client(
      { data: [ROW, { ...ROW, code: 'token_expired' }], error: null },
      { data: [{ provider: '3speak', provider_account_id: 'hive-1', account_name: ' projeto ' }], error: null },
    );
    expect(await read(fake)).toEqual([{ provider: '3speak', accountId: 'hive-1', code: 'rc_quota', accountName: 'projeto' }]);
  });

  it('does not read accounts when nothing is muted', async () => {
    const fake = client({ data: [], error: null });
    expect(await read(fake)).toEqual([]);
    expect(fake.from).toHaveBeenCalledTimes(1);
  });

  it('keeps the mute without a name when the accounts read fails', async () => {
    const fake = client({ data: [ROW], error: null }, { data: null, error: { message: 'down' } });
    expect(await read(fake)).toEqual([{ provider: '3speak', accountId: 'hive-1', code: 'rc_quota', accountName: null }]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('shows every alert when the mutes read fails', async () => {
    expect(await read(client({ data: null, error: { message: 'down' } }))).toEqual([]);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});
