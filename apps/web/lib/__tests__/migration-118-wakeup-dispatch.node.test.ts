import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '118_wakeup-dispatch.sql'), 'utf8');

function functionBody(name: string): string {
  const start = sql.indexOf(`function public.${name}(`);
  expect(start).toBeGreaterThan(-1);
  const end = sql.indexOf('$$;', sql.indexOf('as $$', start) + 5);
  return sql.slice(start, end);
}

describe('118 wake-up dispatch SQL', () => {
  it('adds the dispatch columns idempotently', () => {
    for (const column of ['dispatch_at timestamptz', 'dispatch_version bigint', 'dispatch_set_at timestamptz', 'dispatch_hops integer', 'activity_hook_at timestamptz']) {
      expect(sql).toContain(`add column if not exists ${column}`);
    }
  });

  it('bumps the version and clears the confirmation whenever the next wake-up can change', () => {
    const trigger = functionBody('scheduled_posts_set_dispatch');
    expect(trigger).toContain("new.status in ('ready', 'publishing') then greatest(new.slot_at, coalesce(new.publish_not_before, new.slot_at))");
    expect(trigger).toContain('old.dispatch_version + 1');
    expect(trigger).toContain('new.dispatch_set_at := null');
    expect(sql).toContain('before insert or update of status, slot_at, publish_not_before on public.scheduled_posts');
  });

  it('claims one slot by id only when its version is current, it is due and the owner has access', () => {
    const claim = functionBody('claim_publish_slot');
    expect(claim).toContain('for update of sp skip locked');
    expect(claim).toContain("'outcome', 'locked'");
    expect(claim).toContain('p_version < v_row.dispatch_version');
    expect(claim).toContain('v_row.dispatch_at > p_now');
    expect(claim).toContain('v_access_until <= p_now');
    expect(claim).toContain('publish_not_before = p_now + p_lease');
    expect(claim).toContain("'outcome', 'claimed'");
  });

  it('expires one slot with the same rule as the batch expiry', () => {
    const expire = functionBody('expire_inactive_slot');
    expect(expire).toContain("sp.status = 'ready'");
    expect(expire).toContain('up.access_until <= p_now');
    expect(expire).toContain('skip locked');
  });

  it('claims the activity hook at most once per interval', () => {
    expect(functionBody('claim_activity_hook')).toContain('activity_hook_at <= p_now - p_min_interval');
  });

  it('grants the new functions to the service role only, with a statement timeout', () => {
    for (const fn of [
      'claim_publish_slot(uuid, bigint, timestamptz, interval)',
      'expire_inactive_slot(uuid, timestamptz)',
      'claim_activity_hook(uuid, timestamptz, interval)',
    ]) {
      expect(sql).toContain(`revoke execute on function public.${fn} from authenticated;`);
      expect(sql).toContain(`revoke execute on function public.${fn} from anon;`);
      expect(sql).toContain(`grant execute on function public.${fn} to service_role;`);
      expect(sql).toContain(`alter function public.${fn} set statement_timeout = '30s';`);
    }
  });
});
