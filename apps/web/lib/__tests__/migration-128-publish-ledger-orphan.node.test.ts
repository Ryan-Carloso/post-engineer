import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '128_publish-ledger-orphan.sql'), 'utf8');
const check = readFileSync(join(root, 'scripts', 'db', 'check-publish-ledger-orphan.sql'), 'utf8');

const body = sql.slice(sql.indexOf('as $$'), sql.indexOf('$$;'));
const OLD_ARGS = 'text, text, text, uuid, integer, text';
const NEW_ARGS = 'text, text, text, uuid, integer, text, text, boolean';

describe('128 publish ledger orphan SQL', () => {
  it('replaces the claim function under a widened signature', () => {
    expect(sql).toContain(`drop function if exists public.claim_publish_ledger(${OLD_ARGS});`);
    expect(sql).toContain('create or replace function public.claim_publish_ledger(');
    expect(sql).toContain('p_previous_token text,');
    expect(sql).toContain('p_reclaim boolean');
  });

  it('resumes the claim the caller already holds instead of waiting for its own lease', () => {
    expect(body).toContain('v_ours := p_previous_token is not null and v_row.claim_token = p_previous_token;');
    expect(body).toContain('if v_row.lease_until > now() and not v_ours then');
    expect(body).toContain("jsonb_build_object('outcome', 'in_progress')");
  });

  it('never claims an expired in-progress row without the token or a proof it was safe', () => {
    expect(body).toContain('if v_row.lease_until <= now() and not v_ours and not coalesce(p_reclaim, false) then');
    expect(body).toContain("jsonb_build_object('outcome', 'orphaned')");
  });

  it('replays a published or unknown row before it looks at the lease', () => {
    expect(body).toContain("jsonb_build_object('outcome', 'published', 'result', v_row.result)");
    expect(body).toContain("jsonb_build_object('outcome', 'unknown')");
    expect(body.indexOf("v_row.status = 'published'")).toBeLessThan(body.indexOf("v_row.status = 'in_progress'"));
  });

  it('grants the new signature to the service role only', () => {
    expect(sql).toContain(`revoke execute on function public.claim_publish_ledger(${NEW_ARGS}) from public;`);
    expect(sql).toContain(`revoke execute on function public.claim_publish_ledger(${NEW_ARGS}) from authenticated;`);
    expect(sql).toContain(`grant execute on function public.claim_publish_ledger(${NEW_ARGS}) to service_role;`);
  });

  it('pins the orphan rule with a database check', () => {
    expect(check).toContain("'orphaned', 'a row that expired in progress with no token of ours is not claimed again'");
    expect(check).toContain("'claimed', 'the invocation that holds the token resumes its own claim'");
    expect(check).toContain("'claimed', 'a row whose stored media state proves nothing was posted is reclaimed'");
    expect(check).toContain("'unknown', 'a row marked unknown stays unknown even when a reclaim is asked for'");
  });
});
