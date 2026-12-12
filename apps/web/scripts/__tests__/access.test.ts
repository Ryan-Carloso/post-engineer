import { describe, expect, it, vi } from 'vitest';
import { parseArgs, readEnv, run } from '../access.mjs';

function fakeSupabase(rows: { id: string }[] | null = [{ id: 'user-9' }]) {
  const calls: { table?: string; rpc?: string; args?: unknown; upsert?: unknown }[] = [];
  return {
    calls,
    from(table: string) {
      return {
        upsert: (values: unknown, options: unknown) => ({
          select: async () => {
            calls.push({ table, upsert: values, args: options });
            return { data: rows, error: null };
          },
        }),
      };
    },
    rpc: async (name: string, args: unknown) => {
      calls.push({ rpc: name, args });
      return { error: null };
    },
  };
}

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
    expect(() => parseArgs(['sync'])).toThrow(/usage:/);
  });

  it('requires the Supabase URL and service key', () => {
    expect(() => readEnv({})).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
    expect(() => readEnv({ NEXT_PUBLIC_SUPABASE_URL: 'https://x' })).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
  });

  it('grants access by writing access_until for the matched email', async () => {
    const supabase = fakeSupabase();
    const admin = {
      listUsers: async () => ({ data: { users: [{ id: 'user-9', email: 'A@B.c' }] }, error: null }),
    };
    const granted = await run(['grant', '--email', 'a@b.c', '--until', '2027-01-01T00:00:00Z'], {
      supabase: { ...supabase, auth: { admin } },
      log: () => {},
    });
    expect(granted).toEqual({ updated: 1 });
    expect(supabase.calls[0]).toEqual({
      table: 'user_profiles',
      upsert: { id: 'user-9', access_until: '2027-01-01T00:00:00.000Z' },
      args: { onConflict: 'id' },
    });
  });

  it('fails loudly when the grant upsert returns no row', async () => {
    const supabase = fakeSupabase([]);
    const admin = {
      listUsers: async () => ({ data: { users: [{ id: 'user-9', email: 'a@b.c' }] }, error: null }),
    };
    await expect(
      run(['grant', '--email', 'a@b.c', '--until', '2027-01-01T00:00:00Z'], {
        supabase: { ...supabase, auth: { admin } },
        log: () => {},
      }),
    ).rejects.toThrow(/no profile for a@b\.c/);
  });

  it('fails loudly when no user matches the email', async () => {
    const supabase = { ...fakeSupabase(), auth: { admin: { listUsers: async () => ({ data: { users: [] }, error: null }) } } };
    await expect(run(['revoke', '--email', 'nobody@b.c'], { supabase, log: () => {} })).rejects.toThrow(/no user with email/);
  });

  it('revokes through the SQL function', async () => {
    const supabase = fakeSupabase();
    const admin = { listUsers: async () => ({ data: { users: [{ id: 'user-9', email: 'a@b.c' }] }, error: null }) };
    const now = () => new Date('2026-11-27T00:00:00Z');
    const log = vi.fn();
    await run(['revoke', '--email', 'a@b.c'], { supabase: { ...supabase, auth: { admin } }, log, now });
    expect(supabase.calls[0]).toEqual({ rpc: 'revoke_access', args: { p_user_id: 'user-9' } });
    expect(log).toHaveBeenCalledWith('revoked a@b.c at 2026-11-27T00:00:00.000Z');
  });
});
