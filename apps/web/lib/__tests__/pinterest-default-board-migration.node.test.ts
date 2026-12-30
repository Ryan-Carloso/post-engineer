import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';

const sql = readFileSync(join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '181_pinterest-default-board.sql'), 'utf8');

describe('supabase/migrations/181_pinterest-default-board.sql', () => {
  it('adds the board to the account and can run twice', () => {
    expect(sql).toContain('alter table public.social_accounts');
    expect(sql).toContain('add column if not exists pinterest_board_id text');
    expect(sql).toContain('add column if not exists pinterest_board_name text');
  });

  it('lets the signed-in owner read the board but never write it', () => {
    expect(sql).toContain('grant select (pinterest_board_id, pinterest_board_name) on table public.social_accounts to authenticated');
    expect(sql).not.toMatch(/grant (insert|update|all)/i);
  });
});
