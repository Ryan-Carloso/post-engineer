import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import { ACCOUNT_PROVIDERS, LIVE_PROVIDERS, SOCIAL_PROVIDERS } from '@/lib/contracts/providers';
import { REQUIRED_COLUMNS } from '@/lib/schema-expectations.gen';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '170_remove-rumble-provider.sql'), 'utf8');
const snapshot = JSON.parse(readFileSync(join(root, 'supabase', 'schema.snapshot.json'), 'utf8')) as {
  tables: Record<
    string,
    {
      columns: Array<{ name: string }>;
      constraints: Record<string, string>;
    }
  >;
};
const databaseGen = readFileSync(join(root, 'apps/web/lib/supabase/database.gen.ts'), 'utf8');
const readme = readFileSync(join(root, 'supabase', 'README.md'), 'utf8');

function checkProviders(constraint: string): string[] {
  const start = sql.indexOf(`add constraint ${constraint}`);
  expect(start, `${constraint} must be added`).toBeGreaterThanOrEqual(0);
  const match = /check \(provider in \(([^)]*)\)\)/.exec(sql.slice(start));
  if (match === null) throw new Error(`${constraint} must declare a provider list`);
  return match[1].split(',').map((entry) => entry.trim().replace(/^'|'$/g, ''));
}

function functionBody(name: string): string {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  expect(start, `${name} must be replaced`).toBeGreaterThanOrEqual(0);
  const end = sql.indexOf('$$;', sql.indexOf('as $$', start) + 5);
  return sql.slice(start, end);
}

describe('supabase/migrations/170_remove-rumble-provider.sql', () => {
  it('removes Rumble rows and schedule bindings before tightening the checks', () => {
    for (const statement of [
      "delete from public.live_destinations where provider = 'rumble'",
      "delete from public.persona_default_accounts where provider = 'rumble'",
      "delete from public.post_metrics where provider = 'rumble'",
      "delete from public.post_metrics_daily where provider = 'rumble'",
      "delete from public.social_accounts where provider = 'rumble'",
      "array_remove(providers, 'rumble')",
    ]) {
      expect(sql).toContain(statement);
    }
  });

  it('drops the Rumble account column and the static live connection column', () => {
    expect(sql).toContain('drop column if exists rumble_account_ids');
    expect(sql).toContain('drop column if exists encrypted_rumble_live_connection');
  });

  it.each([
    ['social_accounts_provider_check', ACCOUNT_PROVIDERS],
    ['post_metrics_provider_check', SOCIAL_PROVIDERS],
    ['post_metrics_daily_provider_check', SOCIAL_PROVIDERS],
    ['live_destinations_provider_check', LIVE_PROVIDERS],
  ] as const)('%s allows exactly the providers the registry declares', (constraint, providers) => {
    expect(checkProviders(constraint).sort()).toEqual([...providers].sort());
    expect(checkProviders(constraint)).not.toContain('rumble');
  });

  it.each(['claim_publish_slot', 'claim_next_publish_slot'])(
    '%s is recreated without the Rumble account column and keeps the 30s timeout',
    (name) => {
      const body = functionBody(name);
      expect(body).not.toContain('rumble_account_ids');
      expect(body).toContain("'threespeak_account_ids', s.threespeak_account_ids");
      expect(sql).toContain(`alter function public.${name}(`);
      expect(sql).toContain("set statement_timeout = '30s'");
    },
  );

  it('keeps the schema snapshot in sync without Rumble', () => {
    expect(snapshot.tables.schedules.columns.map((column) => column.name)).not.toContain('rumble_account_ids');
    expect(snapshot.tables.social_accounts.columns.map((column) => column.name)).not.toContain(
      'encrypted_rumble_live_connection',
    );
    for (const [table, constraint] of [
      ['social_accounts', 'social_accounts_provider_check'],
      ['post_metrics', 'post_metrics_provider_check'],
      ['post_metrics_daily', 'post_metrics_daily_provider_check'],
      ['live_destinations', 'live_destinations_provider_check'],
    ] as const) {
      expect(snapshot.tables[table].constraints[constraint]).not.toContain("'rumble'::text");
    }
  });

  it('updates the generated types, required columns and README', () => {
    expect(REQUIRED_COLUMNS.schedules).not.toContain('rumble_account_ids');
    expect(REQUIRED_COLUMNS.social_accounts).not.toContain('encrypted_rumble_live_connection');
    expect(databaseGen).not.toContain('rumble');
    expect(readme).toContain('| 170 | `migrations/170_remove-rumble-provider.sql` |');
  });
});
