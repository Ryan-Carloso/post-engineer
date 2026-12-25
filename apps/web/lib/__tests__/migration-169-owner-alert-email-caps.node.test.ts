import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '169_owner-alert-email-caps.sql'), 'utf8');

describe('169 owner alert email caps SQL', () => {
  it('claims the non-actionable budget atomically under a per-user lock', () => {
    expect(sql).toContain('create or replace function public.claim_owner_alert_budget(');
    expect(sql).toContain('pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0))');
    expect(sql).toContain("dedup_key like 'budget:nonactionable:%'");
    expect(sql).toContain("sent_at > now() - interval '1 day'");
    expect(sql).toContain("sent_at > now() - interval '7 days'");
    expect(sql).toContain('if sent_last_day >= 1 or sent_last_week >= 2 then');
    expect(sql).toContain("'budget:nonactionable:' || gen_random_uuid()::text");
  });

  it('records, lists and clears suppressed causes', () => {
    expect(sql).toContain('create or replace function public.record_owner_alert_suppressed(');
    expect(sql).toContain('on conflict (user_id, dedup_key) do update');
    expect(sql).toContain('create or replace function public.list_owner_alert_suppressed(');
    expect(sql).toContain("dedup_key like 'suppressed:%'");
    expect(sql).toContain('order by sent_at, dedup_key');
    expect(sql).toContain('create or replace function public.clear_owner_alert_suppressed(');
    expect(sql).toContain('dedup_key = any(p_keys)');
  });

  it('keeps every function security definer with a pinned search path, service role only', () => {
    expect(sql.match(/security definer/g)).toHaveLength(4);
    expect(sql.match(/set search_path = public/g)).toHaveLength(4);
    for (const signature of [
      'claim_owner_alert_budget(uuid)',
      'record_owner_alert_suppressed(uuid, text)',
      'list_owner_alert_suppressed(uuid)',
      'clear_owner_alert_suppressed(uuid, text[])',
    ]) {
      expect(sql).toContain(`revoke execute on function public.${signature} from public;`);
      expect(sql).toContain(`revoke execute on function public.${signature} from anon;`);
      expect(sql).toContain(`revoke execute on function public.${signature} from authenticated;`);
      expect(sql).toContain(`grant execute on function public.${signature} to service_role;`);
    }
  });
});
