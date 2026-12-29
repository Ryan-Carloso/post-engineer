import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';

const sql = readFileSync(join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '179_attention-mutes.sql'), 'utf8');

describe('supabase/migrations/179_attention-mutes.sql', () => {
  it('keys a mute by user, provider, account and code', () => {
    expect(sql).toContain('unique (user_id, provider, account_id, code)');
    expect(sql).toContain('references public.user_profiles(id) on delete cascade');
  });

  it('lets only the owner read, add and remove mutes', () => {
    expect(sql).toContain('alter table public.attention_mutes enable row level security');
    expect(sql).toContain('for select to authenticated using (auth.uid() = user_id)');
    expect(sql).toContain('for insert to authenticated with check (auth.uid() = user_id)');
    expect(sql).toContain('for delete to authenticated using (auth.uid() = user_id)');
    expect(sql).toContain('revoke all on table public.attention_mutes from anon');
    expect(sql).toContain('grant select on table public.attention_mutes to service_role');
  });
});
