import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '133_dispatch-alarm-invariant.sql'), 'utf8');
const body = sql.slice(sql.indexOf('as $$'), sql.indexOf('$$;'));

describe('133 dispatch alarm invariant', () => {
  it('replaces the rearm function and keeps its signature', () => {
    expect(sql).toContain('create or replace function public.rearm_user_slot_dispatch(');
    expect(sql).toContain('p_user_id uuid');
    expect(sql).toContain('p_now timestamptz');
    expect(sql).toContain('p_grace interval');
    expect(sql).toContain('p_limit integer');
  });

  it('re-arms every ready or publishing slot that has no alarm, including one still waiting on YouTube', () => {
    expect(body).toContain("sp.status in ('ready', 'publishing')");
    expect(body).toContain('sp.dispatch_at is null');
    expect(body).toContain('sp.dispatch_set_at is null');
    expect(body).toContain('publish_outcomes = sp.publish_outcomes');
    expect(body).toContain('dispatch_version = sp.dispatch_version + 1');
    expect(body).toContain('dispatch_set_at = null');
  });
});
