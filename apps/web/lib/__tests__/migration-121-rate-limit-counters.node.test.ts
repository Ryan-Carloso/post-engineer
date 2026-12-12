import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '121_rate-limit-counters.sql'), 'utf8');

describe('121 rate limit counters SQL', () => {
  it('creates one counter row per key idempotently, readable by no client role', () => {
    expect(sql).toContain('create table if not exists public.rate_limit_counters');
    expect(sql).toContain('alter table public.rate_limit_counters enable row level security');
    expect(sql).toContain('revoke all on table public.rate_limit_counters from anon');
    expect(sql).toContain('revoke all on table public.rate_limit_counters from authenticated');
  });

  it('increments in one statement and restarts the window once it has ended', () => {
    expect(sql).toContain('on conflict (key) do update');
    expect(sql).toContain('set count = case when c.window_ends_at <= p_now then 1 else c.count + 1 end');
    expect(sql).toContain('window_ends_at = case when c.window_ends_at <= p_now then p_now + v_window else c.window_ends_at end');
  });

  it('prunes a bounded batch of long-expired counters without blocking', () => {
    expect(sql).toContain("where r.window_ends_at <= p_now - interval '1 hour'");
    expect(sql).toContain('limit 50');
    expect(sql).toContain('for update skip locked');
  });

  it('grants the counter to the service role only, with a statement timeout', () => {
    const fn = 'hit_rate_limit(text, integer, timestamptz)';
    expect(sql).toContain(`revoke execute on function public.${fn} from public;`);
    expect(sql).toContain(`revoke execute on function public.${fn} from anon;`);
    expect(sql).toContain(`revoke execute on function public.${fn} from authenticated;`);
    expect(sql).toContain(`grant execute on function public.${fn} to service_role;`);
    expect(sql).toContain(`alter function public.${fn} set statement_timeout = '5s';`);
  });
});
