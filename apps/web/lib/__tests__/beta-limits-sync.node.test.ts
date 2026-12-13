import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import { BETA_SEATS, betaMonthlyPostLimitLabel, nextUtcMonthStart } from '@/lib/beta-limits';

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

describe('beta copy that cannot interpolate the constants', () => {
  const seats = String(BETA_SEATS);
  const posts = betaMonthlyPostLimitLabel();
  const expectations: ReadonlyArray<readonly [string, string]> = [
    ['README.md', `the first ${seats} accounts get in automatically`],
    ['README.pt-BR.md', `as ${seats} primeiras contas entram automaticamente no`],
    ['apps/mcp/README.md', `the first ${seats} accounts are admitted automatically`],
    ['apps/mcp/src/server-instructions.ts', `the first ${seats} accounts are admitted at signup`],
    ['apps/mcp/src/intent-content.ts', `the first ${seats} accounts are admitted at signup`],
    ['apps/web/lib/mcp-install-prompt.ts', `the first ${seats} accounts are admitted at signup`],
    ['apps/web/lib/mcp-install-prompt.ts', `as ${seats} primeiras contas entram no cadastro`],
    ['apps/web/scripts/openapi-schemas.mjs', `allows ${posts} posts per month`],
    ['apps/web/scripts/openapi-videos-schemas.mjs', `allows ${posts} posts per month`],
  ];

  it.each(expectations)('%s states the shared beta limits', (file, fragment) => {
    const text = readFileSync(join(findRepoRoot(import.meta.url), file), 'utf8');
    expect(text).toContain(fragment);
  });

  it('the help page interpolates the shared constants instead of literals', () => {
    const text = readFileSync(join(findRepoRoot(import.meta.url), 'apps', 'web', 'lib', 'docs', 'content', 'help-index.ts'), 'utf8');
    expect(text).toContain('BETA_SEATS');
    expect(text).toContain('betaMonthlyPostLimitLabel()');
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
