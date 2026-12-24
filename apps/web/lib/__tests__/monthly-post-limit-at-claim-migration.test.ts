import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import { betaMonthlyPostLimit } from '../beta-limits';

function readMigration(file: string): string {
  return readFileSync(join(findRepoRoot(import.meta.url), 'supabase', 'migrations', file), 'utf8');
}

const sql = readMigration('167_monthly-post-limit-1000.sql');
const readme = readFileSync(join(findRepoRoot(import.meta.url), 'supabase', 'README.md'), 'utf8');

describe('supabase/migrations/167_monthly-post-limit-1000.sql', () => {
  it('enforces the app monthly cap constant at both claim entries', () => {
    const limit = betaMonthlyPostLimit();
    expect(limit).toBe(1000);
    expect(sql).toMatch(new RegExp(`v_monthly >= ${limit}`));
    expect(sql).toMatch(new RegExp(`\\) < ${limit}`));
    expect(sql).toContain(`'monthly_post_limit', ${limit}`);
  });

  it('counts published and in-progress ledger rows in the claim month (UTC)', () => {
    expect(sql).toMatch(/pl\.status in \('published', 'in_progress'\)/);
    expect(sql).toMatch(/date_trunc\('month', p_now at time zone 'utc'\) at time zone 'utc'/);
  });

  it('parks an over-cap ready slot until the next UTC month and answers monthly_limit_reached', () => {
    expect(sql).toMatch(/'monthly_limit_reached'/);
    expect(sql).toMatch(/publish_not_before = \(date_trunc\('month', p_now at time zone 'utc'\) \+ interval '1 month'\) at time zone 'utc'/);
    expect(sql).toMatch(/v_row\.status = 'ready'/);
  });

  it('never blocks a resumed publishing slot at the cap', () => {
    expect(sql).toMatch(/sp\.status = 'publishing'\s+or\s+\(/);
  });

  it('keeps the provider account columns from 160 in both claim payloads', () => {
    expect(sql).toContain("'hashnode_account_ids', s.hashnode_account_ids");
    expect(sql).toContain("'devto_account_ids', s.devto_account_ids");
    expect(sql).toContain("'blogger_account_ids', s.blogger_account_ids");
    expect(sql).toContain("'mastodon_account_ids', s.mastodon_account_ids");
  });

  it('keeps the 30s statement timeout and service-role-only grants', () => {
    expect(sql).toContain("set statement_timeout = '30s'");
    expect(sql).toContain('revoke execute on function public.claim_publish_slot');
    expect(sql).toContain('grant execute on function public.claim_next_publish_slot(timestamptz, interval) to service_role');
  });

  it('is listed in supabase/README.md', () => {
    expect(readme).toContain('| 167 | `migrations/167_monthly-post-limit-1000.sql` |');
  });
});
