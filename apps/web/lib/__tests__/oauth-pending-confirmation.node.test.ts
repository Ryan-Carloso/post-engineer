import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  claimPendingConfirmation,
  createPendingConfirmationState,
  readPendingConfirmation,
  restorePendingConfirmation,
  storePendingConfirmation,
  type PendingConfirmationAccount,
} from '@/lib/oauth/pending-confirmation';

const VALID_KEY = Buffer.alloc(32, 7).toString('base64');
const originalKey = process.env.TOKEN_ENCRYPTION_KEY;

beforeEach(() => {
  process.env.TOKEN_ENCRYPTION_KEY = VALID_KEY;
});

afterEach(() => {
  if (originalKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
  else process.env.TOKEN_ENCRYPTION_KEY = originalKey;
});

type Row = Record<string, unknown> & { state_hash: string; user_id: string; provider: string; expires_at: string };

function pick(row: Row, columns: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const raw of columns.split(',')) {
    const column = raw.trim();
    if (column !== '') out[column] = row[column] ?? null;
  }
  return out;
}

function makeFake() {
  const rows = new Map<string, Row>();
  const matches = (row: Row, filters: Array<(r: Row) => boolean>) => filters.every((f) => f(row));

  function selectChain(filters: Array<(r: Row) => boolean>, columns: string) {
    const chain = {
      eq: (column: string, value: string) => selectChain([...filters, (r) => r[column] === value], columns),
      gt: (column: string, value: string) =>
        selectChain([...filters, (r) => String(r[column]) > value], columns),
      maybeSingle: async () => {
        const found = [...rows.values()].find((r) => matches(r, filters));
        return { data: found === undefined ? null : pick(found, columns), error: null };
      },
    };
    return chain;
  }

  function deleteChain(filters: Array<(r: Row) => boolean>) {
    const chain = {
      eq: (column: string, value: string) => deleteChain([...filters, (r) => r[column] === value]),
      gt: (column: string, value: string) => deleteChain([...filters, (r) => String(r[column]) > value]),
      select: async (columns: string) => {
        const removed: Row[] = [];
        for (const row of [...rows.values()]) {
          if (matches(row, filters)) {
            rows.delete(row.state_hash);
            removed.push(row);
          }
        }
        return { data: removed.map((r) => pick(r, columns)), error: null };
      },
    };
    return chain;
  }

  return {
    rows,
    from: () => ({
      insert: async (row: Row) => {
        rows.set(row.state_hash, row);
        return { error: null };
      },
      select: (columns: string) => selectChain([], columns),
      delete: () => deleteChain([]),
    }),
  };
}

const ACCOUNT: PendingConfirmationAccount = {
  providerAccountId: 'ig-1',
  accountName: 'alice',
  accountMetadata: { username: 'alice', profileSyncedAt: '2026-01-01T00:00:00.000Z' },
  tokens: { access_token: 'secret-token', token_type: 'bearer', expiry_date: 123 },
  tokenExpiresAt: new Date('2026-06-01T00:00:00.000Z'),
};

describe('oauth pending confirmation (#1453)', () => {
  it('stores a pending account and reads it back for the owner only, with tokens intact', async () => {
    const fake = makeFake();
    const { state } = createPendingConfirmationState();
    await storePendingConfirmation(fake as never, { userId: 'user-1', provider: 'instagram', state, accounts: [ACCOUNT] });

    const read = await readPendingConfirmation(fake as never, state, 'user-1');
    expect(read?.provider).toBe('instagram');
    expect(read?.accounts).toHaveLength(1);
    expect(read?.accounts[0].providerAccountId).toBe('ig-1');
    expect(read?.accounts[0].accountName).toBe('alice');
    expect(read?.accounts[0].tokens.access_token).toBe('secret-token');
    expect(read?.accounts[0].tokenExpiresAt).toBeInstanceOf(Date);
    expect((read?.accounts[0].tokenExpiresAt as Date).toISOString()).toBe('2026-06-01T00:00:00.000Z');

    expect(await readPendingConfirmation(fake as never, state, 'user-2')).toBeNull();
  });

  it('claim is single-use, wrong-user claim saves nothing and leaves the row, restore brings it back', async () => {
    const fake = makeFake();
    const { state } = createPendingConfirmationState();
    await storePendingConfirmation(fake as never, { userId: 'user-1', provider: 'instagram', state, accounts: [ACCOUNT] });

    expect(await claimPendingConfirmation(fake as never, state, 'user-2')).toBeNull();
    expect(fake.rows.size).toBe(1);

    const claimed = await claimPendingConfirmation(fake as never, state, 'user-1');
    expect(claimed?.accounts[0].accountName).toBe('alice');
    expect(await claimPendingConfirmation(fake as never, state, 'user-1')).toBeNull();
    expect(fake.rows.size).toBe(0);

    if (claimed === null) throw new Error('expected claim');
    await restorePendingConfirmation(fake as never, claimed.row);
    expect(await readPendingConfirmation(fake as never, state, 'user-1')).not.toBeNull();
  });

  it('an expired pending confirmation reads and claims as nothing', async () => {
    const fake = makeFake();
    const { state } = createPendingConfirmationState();
    await storePendingConfirmation(fake as never, {
      userId: 'user-1',
      provider: 'instagram',
      state,
      accounts: [ACCOUNT],
      ttlSeconds: -10,
    });
    expect(await readPendingConfirmation(fake as never, state, 'user-1')).toBeNull();
    expect(await claimPendingConfirmation(fake as never, state, 'user-1')).toBeNull();
  });
});
