import { beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';

vi.mock('server-only', () => ({}));

import {
  BLOGGER_PENDING_TTL_SECONDS,
  consumeBloggerPendingState,
  createBloggerPendingState,
  readBloggerPendingBlogs,
  readBloggerPendingSelection,
  storeBloggerPendingSelection,
} from '@/lib/blogger-pending';
import { decryptTokens, encryptTokens } from '@/lib/token-crypto';
import type { BloggerToken } from '@/lib/blogger';

interface StoredRow {
  state_hash: string;
  user_id: string;
  provider: string;
  nonce: string;
  redirect_uri: string;
  expires_at: string;
  pending_tokens?: string | null;
  pending_blogs?: unknown;
}

function fakeSupabase(rows: StoredRow[]) {
  const filters = (row: StoredRow, eqs: Array<[string, unknown]>, gts: Array<[string, unknown]>): boolean => {
    for (const [column, value] of eqs) {
      if ((row as unknown as Record<string, unknown>)[column] !== value) return false;
    }
    for (const [column, value] of gts) {
      const rowValue = (row as unknown as Record<string, unknown>)[column];
      if (typeof rowValue !== 'string' || typeof value !== 'string' || rowValue <= value) return false;
    }
    return true;
  };

  return {
    from(table: string) {
      if (table !== 'oauth_states') throw new Error(`unexpected table ${table}`);
      const eqs: Array<[string, unknown]> = [];
      const gts: Array<[string, unknown]> = [];
      let mode: 'select' | 'delete' | 'insert' = 'select';
      let inserted: StoredRow | null = null;
      let columns: string | null = null;

      const chain = {
        select(value: string) {
          columns = value;
          return chain;
        },
        insert(value: StoredRow) {
          mode = 'insert';
          inserted = value;
          return chain;
        },
        delete() {
          mode = 'delete';
          return chain;
        },
        eq(column: string, value: unknown) {
          eqs.push([column, value]);
          return chain;
        },
        gt(column: string, value: unknown) {
          gts.push([column, value]);
          return chain;
        },
        maybeSingle: async () => {
          const found = rows.find((row) => filters(row, eqs, gts)) ?? null;
          if (found === null) return { data: null, error: null };
          const result: Record<string, unknown> = {};
          for (const key of (columns ?? '').split(',').map((entry) => entry.trim())) {
            result[key] = (found as unknown as Record<string, unknown>)[key];
          }
          return { data: result, error: null };
        },
        then(resolve: (value: { data: unknown; error: unknown }) => void) {
          if (mode === 'insert') {
            if (inserted !== null) rows.push(inserted);
            return Promise.resolve({ data: null, error: null }).then(resolve);
          }
          if (mode === 'delete') {
            const removed = rows.filter((row) => filters(row, eqs, gts));
            for (const row of removed) rows.splice(rows.indexOf(row), 1);
            const data = columns === null ? null : removed.map((row) => ({ state_hash: row.state_hash }));
            return Promise.resolve({ data, error: null }).then(resolve);
          }
          return Promise.resolve({ data: rows.filter((row) => filters(row, eqs, gts)), error: null }).then(resolve);
        },
      };
      return chain;
    },
  } as never;
}

const TOKEN: BloggerToken = {
  accessToken: 'secret-access-token',
  refreshToken: 'secret-refresh-token',
  expiresInSeconds: 3600,
  tokenType: 'Bearer',
  scope: 'https://www.googleapis.com/auth/blogger',
  expiresAt: new Date(Date.now() + 3600 * 1000),
};

const BLOGS = [
  {
    id: '101',
    name: 'My Blog',
    url: 'https://myblog.blogspot.com/',
    customDomain: 'blog.example.com',
    avatarUrl: 'https://blogger.googleusercontent.com/a.png',
  },
  {
    id: '202',
    name: 'Second',
    url: 'https://second.example.com/',
    customDomain: null,
    avatarUrl: null,
  },
];

const baseKey = Buffer.alloc(32, 7).toString('base64');

beforeEach(() => {
  vi.stubEnv('TOKEN_ENCRYPTION_KEY', baseKey);
});

describe('createBloggerPendingState', () => {
  it('creates an unguessable state and nonce', () => {
    const first = createBloggerPendingState();
    const second = createBloggerPendingState();
    expect(first.state).not.toBe(second.state);
    expect(first.nonce).not.toBe(second.nonce);
    expect(crypto.createHash('sha256').update(first.state).digest('hex')).toHaveLength(64);
    expect(first.state.length).toBeGreaterThanOrEqual(40);
  });
});

describe('Blogger pending selection storage', () => {
  it('stores tokens encrypted with a short TTL, never plaintext, and reads them back with the blog list', async () => {
    const rows: StoredRow[] = [];
    const supabase = fakeSupabase(rows);
    const state = 'pending-state-1';
    await storeBloggerPendingSelection(supabase, {
      userId: 'user-1',
      state,
      nonce: 'nonce-1',
      redirectUri: 'https://app.example/api/blogger-connect/callback',
      token: TOKEN,
      blogs: BLOGS,
    });

    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.state_hash).toBe(crypto.createHash('sha256').update(state).digest('hex'));
    expect(row.provider).toBe('blogger');
    expect(row.user_id).toBe('user-1');
    expect(row.expires_at).toBeTruthy();
    expect(Date.parse(row.expires_at) - Date.now()).toBeGreaterThan((BLOGGER_PENDING_TTL_SECONDS - 5) * 1000);
    expect(Date.parse(row.expires_at) - Date.now()).toBeLessThanOrEqual(BLOGGER_PENDING_TTL_SECONDS * 1000);
    expect(typeof row.pending_tokens).toBe('string');
    expect(row.pending_tokens).not.toContain('secret-access-token');
    expect(row.pending_tokens).not.toContain('secret-refresh-token');
    expect(JSON.stringify(row.pending_blogs)).not.toContain('secret-access-token');

    const decrypted = decryptTokens(row.pending_tokens!, {
      purpose: 'pending-blog-selection',
      userId: 'user-1',
      provider: 'blogger',
      accountId: state,
    });
    expect(decrypted).toMatchObject({
      access_token: 'secret-access-token',
      refresh_token: 'secret-refresh-token',
      token_type: 'Bearer',
      scope: 'https://www.googleapis.com/auth/blogger',
      expiry_date: TOKEN.expiresAt.getTime(),
    });

    await expect(readBloggerPendingBlogs(supabase, state, 'user-1')).resolves.toEqual(BLOGS);
    await expect(readBloggerPendingSelection(supabase, state, 'user-1')).resolves.toEqual({
      tokens: {
        access_token: 'secret-access-token',
        refresh_token: 'secret-refresh-token',
        token_type: 'Bearer',
        scope: 'https://www.googleapis.com/auth/blogger',
        expiry_date: TOKEN.expiresAt.getTime(),
      },
      blogs: BLOGS,
    });
  });

  it('hides an expired pending selection from reads and refuses to consume it', async () => {
    const rows: StoredRow[] = [];
    const supabase = fakeSupabase(rows);
    await storeBloggerPendingSelection(supabase, {
      userId: 'user-1',
      state: 'expired-state',
      nonce: 'nonce-1',
      redirectUri: 'https://app.example/cb',
      token: TOKEN,
      blogs: BLOGS,
      ttlSeconds: -1,
    });
    await expect(readBloggerPendingBlogs(supabase, 'expired-state', 'user-1')).resolves.toBeNull();
    await expect(readBloggerPendingSelection(supabase, 'expired-state', 'user-1')).resolves.toBeNull();
    await expect(consumeBloggerPendingState(supabase, 'expired-state', 'user-1')).resolves.toBe(false);
    expect(rows).toHaveLength(1);
  });

  it('scopes reads and consumption to the owning user and provider', async () => {
    const rows: StoredRow[] = [];
    const supabase = fakeSupabase(rows);
    await storeBloggerPendingSelection(supabase, {
      userId: 'user-1',
      state: 's1',
      nonce: 'n1',
      redirectUri: 'https://app.example/cb',
      token: TOKEN,
      blogs: BLOGS,
    });
    await expect(readBloggerPendingSelection(supabase, 's1', 'user-2')).resolves.toBeNull();
    await expect(consumeBloggerPendingState(supabase, 's1', 'user-2')).resolves.toBe(false);
    await expect(consumeBloggerPendingState(supabase, 's1', 'user-1')).resolves.toBe(true);
    expect(rows).toHaveLength(0);
    await expect(consumeBloggerPendingState(supabase, 's1', 'user-1')).resolves.toBe(false);
  });

  it('returns null for a corrupted encrypted payload or invalid blog JSON instead of throwing', async () => {
    const rows: StoredRow[] = [
      {
        state_hash: crypto.createHash('sha256').update('corrupt').digest('hex'),
        user_id: 'user-1',
        provider: 'blogger',
        nonce: 'n',
        redirect_uri: 'https://app.example/cb',
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        pending_tokens: 'v1.bad.bad.bad',
        pending_blogs: BLOGS,
      },
      {
        state_hash: crypto.createHash('sha256').update('bad-blogs').digest('hex'),
        user_id: 'user-1',
        provider: 'blogger',
        nonce: 'n',
        redirect_uri: 'https://app.example/cb',
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        pending_tokens: rows0Encrypted(),
        pending_blogs: [{ id: '1', name: 'No URL' }],
      },
    ];
    const supabase = fakeSupabase(rows);
    await expect(readBloggerPendingSelection(supabase, 'corrupt', 'user-1')).resolves.toBeNull();
    await expect(readBloggerPendingSelection(supabase, 'bad-blogs', 'user-1')).resolves.toBeNull();
    await expect(readBloggerPendingBlogs(supabase, 'bad-blogs', 'user-1')).resolves.toBeNull();
  });
});

function rows0Encrypted(): string {
  return encryptTokens({ access_token: 'a', refresh_token: 'r' }, {
    purpose: 'pending-blog-selection',
    userId: 'user-1',
    provider: 'blogger',
    accountId: 'bad-blogs',
  });
}

describe('storeBloggerPendingSelection errors', () => {
  it('wraps a database insert error', async () => {
    const supabase = {
      from: () => ({ insert: async () => ({ error: { code: '23505', message: 'duplicate' } }) }),
    } as never;
    await expect(
      storeBloggerPendingSelection(supabase, {
        userId: 'user-1',
        state: 's',
        nonce: 'n',
        redirectUri: 'https://app.example/cb',
        token: TOKEN,
        blogs: BLOGS,
      }),
    ).rejects.toThrow('Failed to store Blogger pending selection (code=23505): duplicate');
  });
});
