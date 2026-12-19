import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';

const repoRoot = findRepoRoot(import.meta.url);
const migration = readFileSync(
  join(repoRoot, 'supabase', 'migrations', '058_slot-delete-ready.sql'),
  'utf8',
);
const standalone = readFileSync(join(repoRoot, 'supabase', 'slot-delete-guard.sql'), 'utf8');

describe('supabase/migrations/058_slot-delete-ready.sql', () => {
  it('replaces the delete_slot_if_not_last function', () => {
    expect(migration).toContain('create or replace function public.delete_slot_if_not_last(');
  });

  it('allows ready slots alongside pending and failed', () => {
    expect(migration).toContain("if v_status not in ('pending', 'ready', 'failed') then");
  });

  it('keeps the last-slot guard', () => {
    expect(migration).toContain("return 'is_last_slot';");
  });

  it('keeps the standalone guard file in sync on the deletable statuses', () => {
    expect(standalone).toContain("if v_status not in ('pending', 'ready', 'failed', 'expired') then");
    expect(standalone).toContain('create or replace function public.delete_slot_if_not_last(');
  });
});

function functionBody(sql: string): string {
  const match = /function public\.delete_slot_if_not_last\([\s\S]*?\b(declare\b[\s\S]*?\bend;)/i.exec(sql);
  const body = match?.[1];
  if (body === undefined) throw new Error('delete_slot_if_not_last body not found');
  return body.replace(/^\s*--.*$/gm, '').replace(/\s+/g, ' ').trim();
}

describe('supabase/slot-delete-guard.sql mirrors the live delete_slot_if_not_last', () => {
  const live = readFileSync(
    join(repoRoot, 'supabase', 'migrations', '146_remove-approval.sql'),
    'utf8',
  );

  it('pins search_path in the standalone copy', () => {
    expect(standalone).toContain('set search_path = public');
  });

  it('carries the same function body as migration 146', () => {
    expect(functionBody(standalone)).toBe(functionBody(live));
  });

  it('no longer admits a held status', () => {
    expect(functionBody(live)).toContain("if v_status not in ('pending', 'ready', 'failed', 'expired') then");
  });

  it('admits expired slots for deletion', () => {
    expect(functionBody(live)).toContain("'expired'");
  });
});
