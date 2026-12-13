import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import { BETA_SEATS, nextUtcMonthStart } from '@/lib/beta-limits';

const migration = readFileSync(
  join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '097_beta-auto-admit-monthly-limit.sql'),
  'utf8',
);

const liveMigration = readFileSync(
  join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '132_remove-stripe-subscriptions.sql'),
  'utf8',
);

describe('beta limits shared between SQL and TypeScript', () => {
  it('admits new profiles while fewer than BETA_SEATS seats are taken', () => {
    expect(migration).toContain(`if public.beta_seats_taken() < ${BETA_SEATS} then`);
  });

  it('backfills only the free BETA_SEATS seats', () => {
    expect(migration).toContain(`v_free := ${BETA_SEATS} - public.beta_seats_taken();`);
  });

  it('caps the live admission trigger at BETA_SEATS', () => {
    expect(liveMigration).toContain(`if public.beta_seats_taken() < ${BETA_SEATS} then`);
  });
});

describe('nextUtcMonthStart', () => {
  it('returns the first instant of the next UTC month', () => {
    expect(nextUtcMonthStart(new Date('2026-11-30T23:59:59.000Z')).toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it('rolls December over into January of the next year', () => {
    expect(nextUtcMonthStart(new Date('2026-12-15T10:00:00.000Z')).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});
