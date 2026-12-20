import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '151_persona-bible-proposals.sql'), 'utf8');

describe('supabase/migrations/151_persona-bible-proposals.sql', () => {
  it('moves awaiting_owner tests to queued before narrowing the experiments checks', () => {
    const move = sql.indexOf("update public.experiments set status = 'queued' where status = 'awaiting_owner';");
    expect(move).toBeGreaterThan(-1);
    expect(move).toBeLessThan(sql.indexOf('alter table public.experiments drop constraint if exists experiments_status_check;'));
    expect(move).toBeLessThan(sql.indexOf('alter table public.experiments drop constraint if exists experiments_lifecycle_check;'));
    expect(sql).toContain("check (status in ('queued', 'running', 'finished', 'stopped'))");
  });
});
