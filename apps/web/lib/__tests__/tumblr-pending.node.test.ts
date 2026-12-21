import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { hashOAuthState } from '@/lib/oauth-connect';
import {
  claimTumblrPendingState,
  restoreTumblrPendingState,
  createTumblrPendingState,
  readTumblrPendingBlogs,
  readTumblrPendingSelection,
  storeTumblrPendingSelection,
  TUMBLR_PENDING_TTL_SECONDS,
} from '@/lib/tumblr-pending';
import type { TumblrBlog, TumblrToken } from '@/lib/tumblr';

type Row = Record<string, unknown>;

interface FakeOptions {
  fail?: 'insert' | 'read' | 'delete';
}

function pick(row: Row, columns: string): Row {
  const picked: Row = {};
  for (const raw of columns.split(',')) {
    const column = raw.trim();
    picked[column] = row[column];
  }
  return picked;
}

function makeSupabase(rows: Map<string, Row> = new Map(), options: FakeOptions = {}) {
  const tableCalls: string[] = [];
  const predicatesOf = (preds: Array<(row: Row) => boolean>) => (row: Row) => preds.every((p) => p(row));
  const from = (table: string) => {
    tableCalls.push(table);
    return {
      insert: async (row: Row) => {
        if (options.fail === 'insert') return { error: { message: 'insert failed', code: 'XX001' } };
        rows.set(String(row.state_hash), { ...row });
        return { error: null };
      },
      select: (columns: string) => {
        const preds: Array<(row: Row) => boolean> = [];
        const chain = {
          eq(column: string, value: unknown) {
            preds.push((row) => row[column] === value);
            return chain;
          },
          gt(column: string, value: string) {
            preds.push((row) => new Date(String(row[column])).getTime() > new Date(value).getTime());
            return chain;
          },
          maybeSingle: async () => {
            if (options.fail === 'read') return { data: null, error: { message: 'read failed', code: 'XX002' } };
            const found = [...rows.values()].find(predicatesOf(preds));
            return { data: found === undefined ? null : pick(found, columns), error: null };
          },
        };
        return chain;
      },
      delete: () => {
        const preds: Array<(row: Row) => boolean> = [];
        const chain = {
          eq(column: string, value: unknown) {
            preds.push((row) => row[column] === value);
            return chain;
          },
          gt(column: string, value: string) {
            preds.push((row) => new Date(String(row[column])).getTime() > new Date(value).getTime());
            return chain;
          },
          select: async (_columns: string) => {
            if (options.fail === 'delete') return { data: null, error: { message: 'delete failed', code: 'XX003' } };
            const removed = [...rows.entries()].filter(([, row]) => predicatesOf(preds)(row));
            for (const [key] of removed) rows.delete(key);
            return { data: removed.map(([, row]) => pick(row, _columns)), error: null };
          },
        };
        return chain;
      },
    };
  };
  return { supabase: { from } as never, rows, tableCalls };
}

const BLOGS: TumblrBlog[] = [
  {
    identifier: 'blog-uuid-1',
    uuid: 'blog-uuid-1',
    name: 'alpha',
    title: 'Alpha Blog',
    url: 'https://alpha.tumblr.com',
    avatarUrl: 'https://64.media.tumblr.com/avatar.jpg',
  },
  {
    identifier: 'beta',
    uuid: undefined,
    name: 'beta',
    title: null,
    url: null,
    avatarUrl: null,
  },
];

function token(expiresAt = new Date('2026-12-20T12:00:00.000Z')): TumblrToken {
  return {
    accessToken: 'secret-access-token',
    refreshToken: 'secret-refresh-token',
    expiresInSeconds: 2520,
    tokenType: 'bearer',
    scope: 'basic write offline_access',
    expiresAt,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-20T12:00:00.000Z'));
  vi.stubEnv('TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('tumblr-pending', () => {
  it('creates unique high-entropy state and nonce values', () => {
    const first = createTumblrPendingState();
    const second = createTumblrPendingState();
    expect(first.state).not.toBe(second.state);
    expect(first.nonce).not.toBe(second.nonce);
    expect(first.state.length).toBeGreaterThanOrEqual(40);
  });

  it('stores hashed state, encrypted tokens and serialized blogs with a 10-minute TTL', async () => {
    const { supabase, rows } = makeSupabase();
    await storeTumblrPendingSelection(supabase, {
      userId: 'user-1',
      state: 'raw-pending-state',
      nonce: 'nonce-1',
      redirectUri: 'https://app.example/api/tumblr-connect/callback',
      token: token(),
      blogs: BLOGS,
    });

    expect(rows.size).toBe(1);
    const row = rows.get(hashOAuthState('raw-pending-state'));
    expect(row).toBeDefined();
    expect(row?.provider).toBe('tumblr');
    expect(row?.user_id).toBe('user-1');
    expect(row?.nonce).toBe('nonce-1');
    expect(row?.redirect_uri).toBe('https://app.example/api/tumblr-connect/callback');
    expect(row?.expires_at).toBe(
      new Date(Date.now() + TUMBLR_PENDING_TTL_SECONDS * 1000).toISOString(),
    );
    expect(row?.state_hash).not.toBe('raw-pending-state');
    expect(typeof row?.pending_tokens).toBe('string');
    const serializedTokens = String(row?.pending_tokens);
    expect(serializedTokens).not.toContain('secret-access-token');
    expect(serializedTokens).not.toContain('secret-refresh-token');
    expect(row?.pending_blogs).toEqual([
      {
        identifier: 'blog-uuid-1',
        uuid: 'blog-uuid-1',
        name: 'alpha',
        title: 'Alpha Blog',
        url: 'https://alpha.tumblr.com',
        avatarUrl: 'https://64.media.tumblr.com/avatar.jpg',
      },
      {
        identifier: 'beta',
        uuid: null,
        name: 'beta',
        title: null,
        url: null,
        avatarUrl: null,
      },
    ]);
  });

  it('supports a custom TTL', async () => {
    const { supabase, rows } = makeSupabase();
    await storeTumblrPendingSelection(supabase, {
      userId: 'user-1',
      state: 'state-custom',
      nonce: 'nonce-1',
      redirectUri: 'https://app.example/callback',
      token: token(),
      blogs: BLOGS,
      ttlSeconds: 30,
    });
    const row = rows.get(hashOAuthState('state-custom'));
    expect(row?.expires_at).toBe(new Date(Date.now() + 30_000).toISOString());
  });

  it('reads pending blogs only for the owning user, provider and unexpired state', async () => {
    const { supabase } = makeSupabase();
    await storeTumblrPendingSelection(supabase, {
      userId: 'user-1',
      state: 'state-read',
      nonce: 'nonce-1',
      redirectUri: 'https://app.example/callback',
      token: token(),
      blogs: BLOGS,
    });
    await expect(readTumblrPendingBlogs(supabase, 'state-read', 'user-1')).resolves.toEqual(BLOGS);
    await expect(readTumblrPendingBlogs(supabase, 'state-read', 'user-2')).resolves.toBeNull();
    await expect(readTumblrPendingBlogs(supabase, 'other-state', 'user-1')).resolves.toBeNull();
  });

  it('returns null once the pending state expires', async () => {
    const { supabase } = makeSupabase();
    await storeTumblrPendingSelection(supabase, {
      userId: 'user-1',
      state: 'state-expire',
      nonce: 'nonce-1',
      redirectUri: 'https://app.example/callback',
      token: token(),
      blogs: BLOGS,
    });
    expect(await readTumblrPendingBlogs(supabase, 'state-expire', 'user-1')).toEqual(BLOGS);
    vi.advanceTimersByTime(TUMBLR_PENDING_TTL_SECONDS * 1000 + 1);
    await expect(readTumblrPendingBlogs(supabase, 'state-expire', 'user-1')).resolves.toBeNull();
    await expect(readTumblrPendingSelection(supabase, 'state-expire', 'user-1')).resolves.toBeNull();
    await expect(claimTumblrPendingState(supabase, 'state-expire', 'user-1')).resolves.toBeNull();
  });

  it('rejects corrupt or incomplete pending blog payloads', async () => {
    const cases: unknown[] = [
      null,
      'not-an-array',
      [],
      [{ identifier: 'a' }],
      [{ identifier: '', name: 'a' }],
      [{ identifier: 'a', name: '' }],
      [{ identifier: 'a', name: 'not a hostname' }],
      [{ identifier: 'a', name: 'a.tumblr.com.evil' }],
      [{ identifier: 'a', name: 'https://alpha.tumblr.com/extra' }],
      [{ identifier: '   ', name: 'alpha' }],
      [42],
    ];
    for (const pendingBlogs of cases) {
      const stateHash = hashOAuthState('state-corrupt');
      const { supabase } = makeSupabase(
        new Map([
          [
            stateHash,
            {
              state_hash: stateHash,
              user_id: 'user-1',
              provider: 'tumblr',
              expires_at: new Date(Date.now() + 60_000).toISOString(),
              pending_blogs: pendingBlogs,
            },
          ],
        ]),
      );
      await expect(readTumblrPendingBlogs(supabase, 'state-corrupt', 'user-1')).resolves.toBeNull();
    }
  });

  it('skips one unparseable blog and keeps the usable blogs selectable', async () => {
    const stateHash = hashOAuthState('state-mixed');
    const { supabase } = makeSupabase(
      new Map([
        [
          stateHash,
          {
            state_hash: stateHash,
            user_id: 'user-1',
            provider: 'tumblr',
            expires_at: new Date(Date.now() + 60_000).toISOString(),
            pending_blogs: [
              { identifier: 'custom', name: 'not a hostname' },
              { identifier: 'blog-uuid-1', name: 'alpha', title: 'Alpha Blog', url: null, avatarUrl: null },
              null,
            ],
          },
        ],
      ]),
    );
    const blogs = await readTumblrPendingBlogs(supabase, 'state-mixed', 'user-1');
    expect(blogs?.map((blog) => blog.name)).toEqual(['alpha']);
  });

  it('normalizes a valid blog name when reading the pending blogs', async () => {
    const { supabase } = makeSupabase();
    await storeTumblrPendingSelection(supabase, {
      userId: 'user-1',
      state: 'state-normalize',
      nonce: 'nonce-1',
      redirectUri: 'https://app.example/callback',
      token: token(),
      blogs: [{ ...BLOGS[0], name: 'https://Alpha.tumblr.com' }],
    });
    const blogs = await readTumblrPendingBlogs(supabase, 'state-normalize', 'user-1');
    expect(blogs?.[0]?.name).toBe('alpha');
  });

  it('reads and decrypts tokens with parsed blogs', async () => {
    const expiresAt = new Date('2026-12-20T12:40:00.000Z');
    const { supabase } = makeSupabase();
    await storeTumblrPendingSelection(supabase, {
      userId: 'user-1',
      state: 'state-selection',
      nonce: 'nonce-1',
      redirectUri: 'https://app.example/callback',
      token: token(expiresAt),
      blogs: BLOGS,
    });
    const selection = await readTumblrPendingSelection(supabase, 'state-selection', 'user-1');
    expect(selection).not.toBeNull();
    expect(selection?.blogs).toEqual(BLOGS);
    expect(selection?.tokens).toEqual({
      access_token: 'secret-access-token',
      refresh_token: 'secret-refresh-token',
      token_type: 'bearer',
      scope: 'basic write offline_access',
      expiry_date: expiresAt.getTime(),
    });
  });

  it('returns null when pending tokens are tampered, missing or lack an access token', async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const serializedBlogs = BLOGS.map((blog) => ({
      identifier: blog.identifier,
      uuid: blog.uuid ?? null,
      name: blog.name,
      title: blog.title,
      url: blog.url,
      avatarUrl: blog.avatarUrl,
    }));
    const tamperedCases: unknown[] = [
      null,
      '',
      'v1.not.valid',
      'v1.aaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbb.cccccccccccccccccc',
    ];
    for (const pendingTokens of tamperedCases) {
      const stateHash = hashOAuthState('state-token');
      const { supabase } = makeSupabase(
        new Map([
          [
            stateHash,
            {
              state_hash: stateHash,
              user_id: 'user-1',
              provider: 'tumblr',
              expires_at: expiresAt,
              pending_tokens: pendingTokens,
              pending_blogs: serializedBlogs,
            },
          ],
        ]),
      );
      await expect(readTumblrPendingSelection(supabase, 'state-token', 'user-1')).resolves.toBeNull();
    }
  });

  it('claims the pending state atomically, restores it, and leaves other users and providers untouched', async () => {
    const { supabase, rows } = makeSupabase();
    await storeTumblrPendingSelection(supabase, {
      userId: 'user-1',
      state: 'state-consume',
      nonce: 'nonce-1',
      redirectUri: 'https://app.example/callback',
      token: token(),
      blogs: BLOGS,
    });
    await expect(claimTumblrPendingState(supabase, 'state-consume', 'user-2')).resolves.toBeNull();
    expect(rows.size).toBe(1);
    const claimed = await claimTumblrPendingState(supabase, 'state-consume', 'user-1');
    expect(claimed?.state_hash).toBe(hashOAuthState('state-consume'));
    expect(rows.size).toBe(0);
    await expect(claimTumblrPendingState(supabase, 'state-consume', 'user-1')).resolves.toBeNull();
    if (claimed === null) throw new Error('expected a claimed pending state');
    await restoreTumblrPendingState(supabase, claimed);
    expect(rows.size).toBe(1);
    await expect(readTumblrPendingSelection(supabase, 'state-consume', 'user-1')).resolves.not.toBeNull();

    const otherProviderHash = hashOAuthState('state-other');
    await storeTumblrPendingSelection(supabase, {
      userId: 'user-1',
      state: 'state-other',
      nonce: 'nonce-1',
      redirectUri: 'https://app.example/callback',
      token: token(),
      blogs: BLOGS,
    });
    const stored = rows.get(otherProviderHash);
    if (stored !== undefined) stored.provider = 'instagram';
    await expect(claimTumblrPendingState(supabase, 'state-other', 'user-1')).resolves.toBeNull();
    expect(rows.has(otherProviderHash)).toBe(true);
  });

  it('throws descriptive errors when the store fails', async () => {
    const stateHash = hashOAuthState('state-fail');
    const failInsert = makeSupabase(new Map(), { fail: 'insert' });
    await expect(
      storeTumblrPendingSelection(failInsert.supabase, {
        userId: 'user-1',
        state: 'state-fail',
        nonce: 'nonce-1',
        redirectUri: 'https://app.example/callback',
        token: token(),
        blogs: BLOGS,
      }),
    ).rejects.toThrow('Failed to store Tumblr pending selection (code=XX001): insert failed');

    const row = {
      state_hash: stateHash,
      user_id: 'user-1',
      provider: 'tumblr',
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      pending_blogs: [],
      pending_tokens: 'x',
    };
    const failRead = makeSupabase(new Map([[stateHash, row]]), { fail: 'read' });
    await expect(readTumblrPendingBlogs(failRead.supabase, 'state-fail', 'user-1')).rejects.toThrow(
      'Failed to read Tumblr pending selection: read failed',
    );
    await expect(readTumblrPendingSelection(failRead.supabase, 'state-fail', 'user-1')).rejects.toThrow(
      'Failed to read Tumblr pending selection: read failed',
    );

    const failDelete = makeSupabase(new Map([[stateHash, row]]), { fail: 'delete' });
    await expect(claimTumblrPendingState(failDelete.supabase, 'state-fail', 'user-1')).rejects.toThrow(
      'Failed to consume Tumblr pending selection: delete failed',
    );
  });
});
