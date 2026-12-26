import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';

const repoRoot = findRepoRoot(import.meta.url);
const sql = readFileSync(join(repoRoot, 'supabase', 'migrations', '173_slot-attention-dismissals.sql'), 'utf8');

describe('supabase/migrations/173_slot-attention-dismissals.sql', () => {
  it('creates the per-leg dismissal table keyed by user, slot, provider, account and code', () => {
    expect(sql).toContain('create table if not exists public.slot_attention_dismissals');
    expect(sql).toContain('unique (user_id, slot_id, provider, account_id, code)');
    expect(sql).toContain('references public.scheduled_posts(id) on delete cascade');
    expect(sql).toContain('references public.user_profiles(id) on delete cascade');
  });

  it('enables RLS with own-row policies only', () => {
    expect(sql).toContain('alter table public.slot_attention_dismissals enable row level security');
    expect(sql).toContain('for select to authenticated using (auth.uid() = user_id)');
    expect(sql).toContain('for insert to authenticated with check (auth.uid() = user_id)');
    expect(sql).toContain('for delete to authenticated using (auth.uid() = user_id)');
    expect(sql).not.toContain('for update');
    expect(sql).toContain('revoke all on table public.slot_attention_dismissals from anon');
  });

  it('never deletes or updates slots, posts or their history', () => {
    expect(sql).not.toMatch(/delete from public\.scheduled_posts/);
    expect(sql).not.toMatch(/update public\.scheduled_posts/);
    expect(sql).not.toMatch(/drop table/);
  });
});
