import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import { USER_PROMPT_LIMITS } from '@/lib/contracts/prompts';

const repoRoot = findRepoRoot(import.meta.url);

function read(...segments: string[]): string {
  return readFileSync(join(repoRoot, ...segments), 'utf8');
}

const sql = read('supabase', 'migrations', '188_user-prompts-per-user-cap.sql');

describe('supabase/migrations/188_user-prompts-per-user-cap.sql', () => {
  it('caps prompts per owner at the contract numbers, with one code per cap', () => {
    expect(sql).toContain(`v_total >= ${USER_PROMPT_LIMITS.maxPerUser}`);
    expect(sql).toContain(`v_public >= ${USER_PROMPT_LIMITS.maxPublicPerUser}`);
    expect(sql).toContain("errcode = 'PLM01'");
    expect(sql).toContain("errcode = 'PLM02'");
    expect(USER_PROMPT_LIMITS.maxPerUser).toBe(200);
    expect(USER_PROMPT_LIMITS.maxPublicPerUser).toBe(50);
  });

  it('serializes writers per owner with a transaction advisory lock before counting', () => {
    expect(sql).toContain(
      "pg_advisory_xact_lock(hashtextextended('user_prompts:' || new.owner_id::text, 0))",
    );
    expect(sql.indexOf('pg_advisory_xact_lock')).toBeLessThan(sql.indexOf('v_total >='));
  });

  it('checks the total at insert, on owner transfer and on unverifying, and the public cap when a prompt becomes public', () => {
    expect(sql).toContain(
      'before insert or update of visibility, owner_id, verified on public.user_prompts',
    );
    expect(sql).toContain("old.owner_id is distinct from new.owner_id");
    expect(sql).toContain('(old.verified and not new.verified)');
    expect(sql).toContain("old.visibility is distinct from 'public'");
    expect(sql).toContain('old.verified is distinct from new.verified');
    expect(sql).toContain("visibility = 'public'");
  });

  it('never lets verified rows consume or hit a quota', () => {
    expect(sql).toContain('if new.verified then');
    expect(sql).toContain('and not verified');
  });

  it('indexes the verified-first public ordering', () => {
    expect(sql).toContain('user_prompts_public_verified_created_idx');
    expect(sql).toMatch(/\(verified desc, created_at desc, slug asc\)\s+where visibility = 'public'/);
  });

  it('is listed in the migration README and exercised by the CI behaviour checks', () => {
    expect(read('supabase', 'README.md')).toContain('`migrations/188_user-prompts-per-user-cap.sql`');
    expect(read('scripts', 'db', 'check-user-prompts.sql')).toContain('the 201st prompt of one owner is refused (188)');
    expect(read('.github', 'workflows', 'ci.yml')).toContain('scripts/db/check-user-prompts-cap-race.sh');
  });
});
