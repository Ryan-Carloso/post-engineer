import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '128_native-access-lapse.sql'), 'utf8');
const check = readFileSync(join(root, 'scripts', 'db', 'check-native-access-lapse.sql'), 'utf8');

function functionBody(name: string): string {
  const start = sql.indexOf(`function public.${name}(`);
  expect(start).toBeGreaterThan(-1);
  const end = sql.indexOf('as $$', start);
  return sql.slice(start, sql.indexOf('$$;', end + 5));
}

describe('128 native access lapse SQL', () => {
  it('replaces the two functions of 118 instead of adding new ones', () => {
    expect(sql).toContain('create or replace function public.claim_publish_slot(');
    expect(sql).toContain('create or replace function public.expire_inactive_slot(');
    expect(sql).not.toContain('create function public.');
    expect(sql).not.toContain('create table');
    expect(sql).not.toContain('alter table');
  });

  it('hands the slot back when the owner has no access left', () => {
    const claim = functionBody('claim_publish_slot');
    expect(claim).toContain("v_lapsed := v_access_until is null or v_access_until <= p_now;");
    expect(claim).toContain("return jsonb_build_object('outcome', 'access_lapsed', 'slot', v_slot);");
  });

  it('leaves a lapsed slot alone instead of moving it to publishing', () => {
    const claim = functionBody('claim_publish_slot');
    expect(claim).toContain('if not v_lapsed then');
    expect(claim).toContain("set status = 'publishing'");
    expect(claim).toContain('publish_not_before = p_now + p_lease');
    expect(claim).toContain('dispatch_hops = case when v_row.status = ');
  });

  it('builds the slot payload once, for both answers', () => {
    const claim = functionBody('claim_publish_slot');
    expect(claim.match(/'schedules', \(/g)).toHaveLength(1);
    expect(claim).toContain("return jsonb_build_object('outcome', 'claimed', 'slot', v_slot);");
  });

  it('keeps the claim rules of 118', () => {
    const claim = functionBody('claim_publish_slot');
    expect(claim).toContain('for update of sp skip locked');
    expect(claim).toContain("return jsonb_build_object('outcome', 'locked');");
    expect(claim).toContain('p_version < v_row.dispatch_version');
    expect(claim).toContain('v_row.dispatch_at > p_now');
  });

  it('expires a ready slot before its slot_at and a publishing slot as well', () => {
    const expire = functionBody('expire_inactive_slot');
    expect(expire).toContain("sp.status in ('ready', 'publishing')");
    expect(expire).not.toContain('slot_at');
    expect(expire).toContain('up.access_until <= p_now');
    expect(expire).toContain("set status = 'expired'");
    expect(expire).toContain('publish_not_before = null');
    expect(expire).toContain('for update of sp skip locked');
  });

  it('leaves the interval sweep on its own rule', () => {
    expect(sql).not.toContain('expire_inactive_ready_slots');
    expect(check).toContain('the interval sweep expires only the lapsed slot whose time has come');
  });

  it('proves the behaviour in scripts/db/check-native-access-lapse.sql', () => {
    expect(check).toContain('the access check wakes the slot 15 minutes before it publishes');
    expect(check).toContain('a ready slot expires at the access check, before its slot_at');
    expect(check).toContain('a publishing slot of a lapsed owner expires');
    expect(check).toContain('expiry leaves a slot alone while the access holds');
  });
});
