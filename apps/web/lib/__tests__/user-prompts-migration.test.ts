import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';

const repoRoot = findRepoRoot(import.meta.url);

function read(...segments: string[]): string {
  return readFileSync(join(repoRoot, ...segments), 'utf8');
}

const sql = read('supabase', 'migrations', '076_user-prompts.sql');

describe('supabase/migrations/076_user-prompts.sql', () => {
  it('creates the table idempotently with a private default', () => {
    expect(sql).toContain('create table if not exists public.user_prompts');
    expect(sql).toContain("visibility text not null default 'private'");
    expect(sql).toContain("check (visibility in ('private', 'public'))");
  });

  it('is service-role only: RLS on, no policy, grants revoked from session roles', () => {
    expect(sql).toContain('alter table public.user_prompts enable row level security');
    expect(sql).not.toMatch(/create\s+policy/i);
    expect(sql).toContain('revoke all on table public.user_prompts from anon, authenticated');
  });

  it('keeps public slugs globally unique with a partial unique index', () => {
    expect(sql).toContain('create unique index if not exists user_prompts_public_slug_unique');
    expect(sql).toMatch(/\(slug\)\s+where visibility = 'public'/);
  });

  it('has no review columns, since publishing needs no approval in beta', () => {
    for (const column of ['status', 'approved_hash', 'content_hash', 'reviewed_by', 'rejection_reason']) {
      expect(sql, column).not.toMatch(new RegExp(`\\b${column}\\b\\s+(text|uuid|timestamptz)`));
    }
  });

  it('is listed in the migration README and exercised by the CI behaviour check', () => {
    expect(read('supabase', 'README.md')).toContain('`migrations/076_user-prompts.sql`');
    expect(read('.github', 'workflows', 'ci.yml')).toContain('scripts/db/check-user-prompts.sql');
    expect(read('scripts', 'db', 'check-user-prompts.sql')).toContain('two public prompts cannot share a slug');
  });
});

describe('supabase/migrations/182_user-prompts-limits.sql', () => {
  const limitsSql = read('supabase', 'migrations', '182_user-prompts-limits.sql');

  it('caps each owner at 200 prompts in total and 50 of them public, under an advisory lock per owner', () => {
    expect(limitsSql).toContain("pg_advisory_xact_lock(hashtextextended('user_prompts:' || new.owner_id::text, 0))");
    expect(limitsSql).toMatch(/count\(\*\)[\s\S]*owner_id = new\.owner_id/);
    expect(limitsSql).toContain('>= 200');
    expect(limitsSql).toContain('>= 50');
  });

  it('raises its own errcode when a cap is passed, so the web layer can answer 409 instead of 500', () => {
    expect(limitsSql).toContain("errcode = 'UPL01'");
  });

  it('guards inserts and visibility, verified and owner changes, counting without the row itself', () => {
    expect(limitsSql).toContain('before insert on public.user_prompts');
    expect(limitsSql).toContain('before update of visibility, verified, owner_id on public.user_prompts');
    expect(limitsSql).toContain('id <> new.id');
  });

  it('exempts verified prompts from the caps', () => {
    expect(limitsSql).toContain('if new.verified then');
  });

  it('is idempotent and listed in the migration README and the behaviour check', () => {
    expect(limitsSql).toContain('drop trigger if exists user_prompts_enforce_limits_insert');
    expect(limitsSql).toContain('drop trigger if exists user_prompts_enforce_limits_update');
    expect(read('supabase', 'README.md')).toContain('`migrations/182_user-prompts-limits.sql`');
    expect(read('scripts', 'db', 'check-user-prompts.sql')).toContain('a user cannot create prompts beyond the total limit (182)');
    expect(read('scripts', 'db', 'check-user-prompts.sql')).toContain('a user cannot publish prompts beyond the public limit (182)');
  });
});

describe('supabase/migrations/109_user-prompts-drop-description.sql', () => {
  const dropSql = read('supabase', 'migrations', '109_user-prompts-drop-description.sql');

  it('drops the description column idempotently so existing prompts keep their rows', () => {
    expect(dropSql).toContain('alter table public.user_prompts drop column if exists description');
  });

  it('is listed in the migration README', () => {
    expect(read('supabase', 'README.md')).toContain('`migrations/109_user-prompts-drop-description.sql`');
  });
});
