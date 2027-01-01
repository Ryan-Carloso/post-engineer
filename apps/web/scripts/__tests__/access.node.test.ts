import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';
import { loadEnvFile, main, parseArgs, readEnv, run } from '../access.mjs';

const SCRIPTS_ROOT = join(findRepoRoot(import.meta.url), 'apps', 'web', 'scripts');

interface FakeErrors {
  upsert?: string;
  rpc?: string;
}

function fakeSupabase(
  rows: { id: string; access_until?: string | null }[] | null = [{ id: 'user-9', access_until: '2027-01-01T00:00:00+00:00' }],
  errors: FakeErrors = {},
) {
  const calls: { table?: string; rpc?: string; args?: unknown; upsert?: unknown; select?: string }[] = [];
  return {
    calls,
    from(table: string) {
      return {
        upsert: (values: unknown, options: unknown) => ({
          select: async (columns: string) => {
            calls.push({ table, upsert: values, args: options, select: columns });
            return { data: rows, error: errors.upsert === undefined ? null : { message: errors.upsert } };
          },
        }),
      };
    },
    rpc: async (name: string, args: unknown) => {
      calls.push({ rpc: name, args });
      return { error: errors.rpc === undefined ? null : { message: errors.rpc } };
    },
  };
}

function adminFor(users: { id: string; email: string }[], error: { message: string } | null = null) {
  return { listUsers: vi.fn(async () => ({ data: { users }, error })) };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('access CLI', () => {
  it('parses grant and revoke commands', () => {
    expect(parseArgs(['grant', '--email', 'a@b.c', '--until', '2027-01-01T00:00:00Z'])).toEqual({
      command: 'grant',
      email: 'a@b.c',
      until: '2027-01-01T00:00:00Z',
    });
    expect(parseArgs(['revoke', '--email', 'a@b.c'])).toEqual({ command: 'revoke', email: 'a@b.c', until: null });
  });

  it('rejects a grant without a valid --until and an unknown flag', () => {
    expect(() => parseArgs(['grant', '--email', 'a@b.c', '--until', 'tomorrow'])).toThrow(/ISO date/);
    expect(() => parseArgs(['grant', '--email', 'a@b.c'])).toThrow(/--until/);
    expect(() => parseArgs(['grant', '--email'])).toThrow(/--email needs a value/);
    expect(() => parseArgs(['grant', '--nope'])).toThrow(/unknown argument/);
    expect(() => parseArgs(['grant', '--until', '2027-01-01T00:00:00Z'])).toThrow(/grant needs --email/);
    expect(() => parseArgs(['revoke'])).toThrow(/revoke needs --email/);
    expect(() => parseArgs(['sync'])).toThrow(/usage:/);
  });

  it('requires the Supabase URL and service key, and returns them when present', () => {
    expect(() => readEnv({})).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
    expect(() => readEnv({ NEXT_PUBLIC_SUPABASE_URL: 'https://x' })).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
    expect(readEnv({ NEXT_PUBLIC_SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: 'k' })).toEqual({
      url: 'https://x',
      serviceKey: 'k',
    });
  });

  it('reads KEY=VALUE lines from apps/web/.env and tolerates a missing file', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pe-access-'));
    try {
      mkdirSync(join(root, 'apps', 'web'), { recursive: true });
      writeFileSync(join(root, 'apps', 'web', '.env'), 'A=1\nB="two"\n# nope\nC=\'three\'\n\nNOPE\n');
      await expect(loadEnvFile(root)).resolves.toEqual({ A: '1', B: 'two', C: 'three' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    await expect(loadEnvFile('/does/not/exist')).resolves.toEqual({});
  });

  it('grants access by writing access_until for the matched email', async () => {
    const supabase = fakeSupabase();
    const admin = adminFor([{ id: 'user-9', email: 'A@B.c' }]);
    const log = vi.fn();
    const granted = await run(['grant', '--email', 'a@b.c', '--until', '2027-01-01T00:00:00Z'], {
      supabase: { ...supabase, auth: { admin } },
      log,
      now: () => new Date('2026-12-31T12:00:00Z'),
    });
    expect(granted).toEqual({ updated: 1 });
    expect(supabase.calls[0]).toEqual({
      table: 'user_profiles',
      upsert: { id: 'user-9', access_until: '2027-01-01T00:00:00.000Z' },
      args: { onConflict: 'id' },
      select: 'id, access_until',
    });
    expect(log).toHaveBeenCalledWith('granted a@b.c access until 2027-01-01T00:00:00.000Z');
  });

  it('refuses a grant whose --until is today or in the past without writing', async () => {
    const now = () => new Date('2026-12-31T12:00:00Z');
    for (const until of ['2026-12-31T12:00:00Z', '2026-12-30T12:00:00Z']) {
      const supabase = fakeSupabase();
      const admin = adminFor([{ id: 'user-9', email: 'a@b.c' }]);
      await expect(
        run(['grant', '--email', 'a@b.c', '--until', until], {
          supabase: { ...supabase, auth: { admin } },
          log: () => {},
          now,
        }),
      ).rejects.toThrow(/must be a valid future date; use revoke/);
      expect(supabase.calls).toEqual([]);
      expect(admin.listUsers).not.toHaveBeenCalled();
    }
  });

  it('refuses a grant whose --until is not a date without lookup or write', async () => {
    const supabase = fakeSupabase();
    const admin = adminFor([{ id: 'user-9', email: 'a@b.c' }]);
    await expect(
      run(['grant', '--email', 'a@b.c', '--until', 'not-a-date'], {
        supabase: { ...supabase, auth: { admin } },
        log: () => {},
      }),
    ).rejects.toThrow(/ISO date|valid future date/);
    expect(supabase.calls).toEqual([]);
    expect(admin.listUsers).not.toHaveBeenCalled();
  });

  it('fails loudly when the stored access_until differs from the requested date', async () => {
    const supabase = fakeSupabase([{ id: 'user-9', access_until: '2099-01-01T00:00:00+00:00' }]);
    const admin = adminFor([{ id: 'user-9', email: 'a@b.c' }]);
    const log = vi.fn();
    await expect(
      run(['grant', '--email', 'a@b.c', '--until', '2027-01-01T00:00:00Z'], {
        supabase: { ...supabase, auth: { admin } },
        log,
        now: () => new Date('2026-12-31T12:00:00Z'),
      }),
    ).rejects.toThrow(/stored access_until 2099-01-01T00:00:00\+00:00 does not match requested 2027-01-01T00:00:00\.000Z/);
    expect(log).not.toHaveBeenCalled();
  });

  it('pages through the auth users until it finds the email', async () => {
    const firstPage = Array.from({ length: 200 }, (_, index) => ({ id: `u-${index}`, email: `u${index}@b.c` }));
    const admin = {
      listUsers: vi.fn(async ({ page }: { page: number }) =>
        page === 1
          ? { data: { users: firstPage }, error: null }
          : { data: { users: [{ id: 'user-9', email: 'a@b.c' }] }, error: null },
      ),
    };
    const supabase = fakeSupabase();
    await run(['revoke', '--email', 'a@b.c'], { supabase: { ...supabase, auth: { admin } }, log: () => {} });
    expect(admin.listUsers).toHaveBeenCalledTimes(2);
    expect(admin.listUsers).toHaveBeenLastCalledWith({ page: 2, perPage: 200 });
    expect(supabase.calls[0]).toEqual({ rpc: 'revoke_access', args: { p_user_id: 'user-9' } });
  });

  it('fails loudly when the user lookup fails', async () => {
    const supabase = fakeSupabase();
    const admin = adminFor([], { message: 'auth down' });
    await expect(
      run(['revoke', '--email', 'a@b.c'], { supabase: { ...supabase, auth: { admin } }, log: () => {} }),
    ).rejects.toThrow(/user lookup failed: auth down/);
  });

  it('fails loudly when the grant upsert returns no row', async () => {
    const supabase = fakeSupabase([]);
    const admin = adminFor([{ id: 'user-9', email: 'a@b.c' }]);
    await expect(
      run(['grant', '--email', 'a@b.c', '--until', '2027-01-01T00:00:00Z'], {
        supabase: { ...supabase, auth: { admin } },
        log: () => {},
        now: () => new Date('2026-12-31T12:00:00Z'),
      }),
    ).rejects.toThrow(/no profile for a@b\.c/);
  });

  it('fails loudly when the grant write fails', async () => {
    const supabase = fakeSupabase([{ id: 'user-9' }], { upsert: 'write down' });
    const admin = adminFor([{ id: 'user-9', email: 'a@b.c' }]);
    await expect(
      run(['grant', '--email', 'a@b.c', '--until', '2027-01-01T00:00:00Z'], {
        supabase: { ...supabase, auth: { admin } },
        log: () => {},
        now: () => new Date('2026-12-31T12:00:00Z'),
      }),
    ).rejects.toThrow(/grant failed: write down/);
  });

  it('fails loudly when no user matches the email', async () => {
    const supabase = { ...fakeSupabase(), auth: { admin: adminFor([]) } };
    await expect(run(['revoke', '--email', 'nobody@b.c'], { supabase, log: () => {} })).rejects.toThrow(/no user with email/);
  });

  it('fails loudly when the revoke RPC fails', async () => {
    const supabase = fakeSupabase(undefined, { rpc: 'rpc down' });
    const admin = adminFor([{ id: 'user-9', email: 'a@b.c' }]);
    await expect(
      run(['revoke', '--email', 'a@b.c'], { supabase: { ...supabase, auth: { admin } }, log: () => {} }),
    ).rejects.toThrow(/revoke failed: rpc down/);
  });

  it('revokes through the SQL function and logs the current time', async () => {
    const supabase = fakeSupabase();
    const admin = adminFor([{ id: 'user-9', email: 'a@b.c' }]);
    const now = () => new Date('2026-11-27T00:00:00Z');
    const log = vi.fn();
    await run(['revoke', '--email', 'a@b.c'], { supabase: { ...supabase, auth: { admin } }, log, now });
    expect(supabase.calls[0]).toEqual({ rpc: 'revoke_access', args: { p_user_id: 'user-9' } });
    expect(log).toHaveBeenCalledWith('revoked a@b.c at 2026-11-27T00:00:00.000Z');
  });

  it('main reads the env, creates the client and logs the updated count', async () => {
    const supabase = fakeSupabase();
    const admin = adminFor([{ id: 'user-9', email: 'a@b.c' }]);
    const client = { ...supabase, auth: { admin } };
    const createClient = vi.fn(() => client);
    const log = vi.fn();
    await main(['revoke', '--email', 'a@b.c'], {
      env: { NEXT_PUBLIC_SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: 'k' },
      createClient,
      log,
    });
    expect(createClient).toHaveBeenCalledWith('https://x', 'k', { auth: { persistSession: false } });
    expect(log).toHaveBeenCalledWith('accounts updated: 1');
  });

  it('runs the entrypoint when the checkout path contains a space', () => {
    const dir = mkdtempSync(join(SCRIPTS_ROOT, 'cli space-'));
    try {
      const script = join(dir, 'access.mjs');
      copyFileSync(join(SCRIPTS_ROOT, 'access.mjs'), script);
      const result = spawnSync(process.execPath, [script], {
        env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: 'k' },
        encoding: 'utf8',
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('usage:');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

});
