import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  claimPendingConfirmation,
  createPendingConfirmationState,
  pendingConfirmationRedirect,
  readPendingConfirmation,
  restorePendingConfirmation,
  storePendingConfirmation,
  type PendingConfirmationAccount,
} from '@/lib/oauth/pending-confirmation';
import { encryptJson } from '@/lib/token-crypto';
import { hashOAuthState } from '@/lib/oauth-connect';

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
        for (const row of rows.values()) {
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

  const BLOB_ACCOUNT = {
    providerAccountId: 'ig-1',
    accountName: 'alice',
    accountMetadata: { username: 'alice' },
    tokens: { access_token: 'secret-token', token_type: 'bearer' },
    tokenExpiresAt: '2026-06-01T00:00:00.000Z',
  };

  function seedBlob(fake: ReturnType<typeof makeFake>, state: string, plaintext: Record<string, unknown>): void {
    const hash = hashOAuthState(state);
    fake.rows.set(hash, {
      state_hash: hash,
      user_id: 'user-1',
      provider: 'instagram',
      nonce: 'oauth-pending-confirmation',
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      encrypted_context: encryptJson(plaintext, {
        purpose: 'oauth-pending-confirmation',
        userId: 'user-1',
        provider: 'instagram',
      }),
    });
  }

  it('surfaces store, read, claim and restore failures instead of swallowing them', async () => {
    const { state } = createPendingConfirmationState();
    const insertFails = {
      from: () => ({ insert: async () => ({ error: { code: '23505', message: 'duplicate key' } }) }),
    };
    await expect(
      storePendingConfirmation(insertFails as never, { userId: 'user-1', provider: 'instagram', state, accounts: [ACCOUNT] }),
    ).rejects.toThrow('code=23505');

    const insertFailsNoCode = {
      from: () => ({ insert: async () => ({ error: { message: 'plain failure' } }) }),
    };
    await expect(
      storePendingConfirmation(insertFailsNoCode as never, { userId: 'user-1', provider: 'instagram', state, accounts: [ACCOUNT] }),
    ).rejects.toThrow('code=unknown');

    const readChain: Record<string, unknown> = {};
    readChain.select = () => readChain;
    readChain.eq = () => readChain;
    readChain.gt = () => readChain;
    readChain.maybeSingle = async () => ({ data: null, error: { message: 'read boom' } });
    await expect(readPendingConfirmation({ from: () => readChain } as never, state, 'user-1')).rejects.toThrow('read boom');

    const claimChain: Record<string, unknown> = {};
    claimChain.eq = () => claimChain;
    claimChain.gt = () => claimChain;
    claimChain.select = async () => ({ data: null, error: { message: 'claim boom' } });
    await expect(
      claimPendingConfirmation({ from: () => ({ delete: () => claimChain }) } as never, state, 'user-1'),
    ).rejects.toThrow('claim boom');

    const restoreFails = {
      from: () => ({ insert: async () => ({ error: { message: 'restore boom' } }) }),
    };
    await expect(restorePendingConfirmation(restoreFails as never, {} as never)).rejects.toThrow('restore boom');
  });

  it('reads a null expiry back as null', async () => {
    const fake = makeFake();
    const { state } = createPendingConfirmationState();
    await storePendingConfirmation(fake as never, {
      userId: 'user-1',
      provider: 'instagram',
      state,
      accounts: [{ ...ACCOUNT, tokenExpiresAt: null }],
    });
    const read = await readPendingConfirmation(fake as never, state, 'user-1');
    expect(read?.accounts[0].tokenExpiresAt).toBeNull();
  });

  it('rejects corrupted, foreign-kind, provider-mismatched and malformed blobs', async () => {
    const fake = makeFake();
    const { state } = createPendingConfirmationState();
    await storePendingConfirmation(fake as never, { userId: 'user-1', provider: 'instagram', state, accounts: [ACCOUNT] });
    const hash = hashOAuthState(state);
    const row = fake.rows.get(hash);
    if (row === undefined) throw new Error('expected stored row');
    row.encrypted_context = 'not-a-ciphertext';
    expect(await readPendingConfirmation(fake as never, state, 'user-1')).toBeNull();

    seedBlob(fake, state, { kind: 'something-else', provider: 'instagram', accounts: [BLOB_ACCOUNT] });
    expect(await readPendingConfirmation(fake as never, state, 'user-1')).toBeNull();

    seedBlob(fake, state, { kind: 'oauth-pending-confirmation', provider: 'threads', accounts: [BLOB_ACCOUNT] });
    expect(await readPendingConfirmation(fake as never, state, 'user-1')).toBeNull();

    seedBlob(fake, state, { kind: 'oauth-pending-confirmation', provider: 'instagram', accounts: [] });
    expect(await readPendingConfirmation(fake as never, state, 'user-1')).toBeNull();

    seedBlob(fake, state, {
      kind: 'oauth-pending-confirmation',
      provider: 'instagram',
      accounts: [{ ...BLOB_ACCOUNT, tokens: { token_type: 'bearer' } }],
    });
    expect(await readPendingConfirmation(fake as never, state, 'user-1')).toBeNull();

    seedBlob(fake, state, {
      kind: 'oauth-pending-confirmation',
      provider: 'instagram',
      accounts: [{ ...BLOB_ACCOUNT, tokenExpiresAt: 'not-a-date' }],
    });
    expect(await readPendingConfirmation(fake as never, state, 'user-1')).toBeNull();

    seedBlob(fake, state, { kind: 'oauth-pending-confirmation', provider: 'instagram', accounts: [BLOB_ACCOUNT] });
    const seeded = fake.rows.get(hash);
    if (seeded === undefined) throw new Error('expected seeded row');
    seeded.encrypted_context = 42;
    expect(await readPendingConfirmation(fake as never, state, 'user-1')).toBeNull();
  });

  it('claim consumes the row even when the blob no longer parses', async () => {
    const fake = makeFake();
    const { state } = createPendingConfirmationState();
    await storePendingConfirmation(fake as never, { userId: 'user-1', provider: 'instagram', state, accounts: [ACCOUNT] });
    const row = fake.rows.get(hashOAuthState(state));
    if (row === undefined) throw new Error('expected stored row');
    row.encrypted_context = 'corrupt';
    expect(await claimPendingConfirmation(fake as never, state, 'user-1')).toBeNull();
    expect(fake.rows.size).toBe(0);
  });

  it('redirects to the confirm page with provider display name and hashed flow', () => {
    const withFlow = pendingConfirmationRedirect('https://app.example/api/instagram-auth/callback?code=c&state=s', 'instagram', 'pending-1', 'orig-state');
    const flowUrl = new URL(withFlow.headers.get('location') ?? '');
    expect(flowUrl.pathname).toBe('/accounts/connect/confirm');
    expect(flowUrl.searchParams.get('state')).toBe('pending-1');
    expect(flowUrl.searchParams.get('provider')).toBe('Instagram');
    expect(flowUrl.searchParams.get('flow')).toBe(hashOAuthState('orig-state'));

    const noFlow = pendingConfirmationRedirect('https://app.example/cb', 'myspace', 'pending-2', null);
    const plainUrl = new URL(noFlow.headers.get('location') ?? '');
    expect(plainUrl.searchParams.get('provider')).toBe('myspace');
    expect(plainUrl.searchParams.has('flow')).toBe(false);
  });
});
