import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import { betaMonthlyPostLimit } from '../beta-limits';

function migration141(): string {
  return readFileSync(
    join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '141_monthly-post-limit-at-claim.sql'),
    'utf8',
  );
}

describe('supabase/migrations/141_monthly-post-limit-at-claim.sql', () => {
  it('enforces the app monthly cap constant at both claim entries', () => {
    const sql = migration141();
    const limit = betaMonthlyPostLimit();
    expect(limit).toBe(200);
    expect(sql).toMatch(new RegExp(`v_monthly >= ${limit}`));
    expect(sql).toMatch(new RegExp(`\\) < ${limit}`));
  });

  it('counts published and in-progress ledger rows in the claim month (UTC)', () => {
    const sql = migration141();
    expect(sql).toMatch(/pl\.status in \('published', 'in_progress'\)/);
    expect(sql).toMatch(/date_trunc\('month', p_now at time zone 'utc'\) at time zone 'utc'/);
  });

  it('parks an over-cap ready slot until the next UTC month and answers monthly_limit_reached', () => {
    const sql = migration141();
    expect(sql).toMatch(/'monthly_limit_reached'/);
    expect(sql).toMatch(/publish_not_before = \(date_trunc\('month', p_now at time zone 'utc'\) \+ interval '1 month'\) at time zone 'utc'/);
    expect(sql).toMatch(/v_row\.status = 'ready'/);
  });

  it('never blocks a resumed publishing slot at the cap', () => {
    const sql = migration141();
    expect(sql).toMatch(/sp\.status = 'publishing'\s+or\s+\(/);
  });
});
