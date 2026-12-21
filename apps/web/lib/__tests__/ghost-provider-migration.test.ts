import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import { ACCOUNT_PROVIDERS, SOCIAL_PROVIDERS } from '@/lib/contracts/providers';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '154_ghost-provider.sql'), 'utf8');
const snapshot = JSON.parse(
  readFileSync(join(root, 'supabase', 'schema.snapshot.json'), 'utf8'),
) as {
  tables: Record<
    string,
    {
      columns?: Array<{ name: string; type: string; default: string; notNull: boolean }>;
      constraints?: Record<string, string>;
    }
  >;
};

function checkProviders(constraint: string): string[] {
  const start = sql.indexOf(`add constraint ${constraint}`);
  expect(start, `${constraint} must be added`).toBeGreaterThanOrEqual(0);
  const match = /check \(\s*provider in \(([^)]*)\)\s*\)/.exec(sql.slice(start));
  if (match === null) throw new Error(`${constraint} must declare a provider list`);
  return match[1]
    .split(',')
    .map((entry) => entry.trim().replace(/^'|'$/g, ''))
    .filter((entry) => entry !== '');
}

function functionBody(name: string): string {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  expect(start, `${name} must be replaced`).toBeGreaterThanOrEqual(0);
  const end = sql.indexOf('$$;', sql.indexOf('as $$', start) + 5);
  return sql.slice(start, end);
}

describe('supabase/migrations/154_ghost-provider.sql', () => {
  it('adds the schedules ghost account column as a non-null text array with an empty default', () => {
    expect(sql).toContain("add column if not exists ghost_account_ids text[] not null default '{}'");
    expect(sql).toMatch(/alter table public\.schedules\b/);
  });

  it.each([
    ['social_accounts_provider_check', 'social_accounts', ACCOUNT_PROVIDERS],
    ['post_metrics_provider_check', 'post_metrics', SOCIAL_PROVIDERS],
    ['post_metrics_daily_provider_check', 'post_metrics_daily', SOCIAL_PROVIDERS],
  ] as const)('drops and re-adds %s with every current provider including ghost', (constraint, table, providers) => {
    const dropAt = sql.indexOf(`alter table public.${table} drop constraint if exists ${constraint}`);
    const addAt = sql.indexOf(`add constraint ${constraint}`);
    expect(dropAt).toBeGreaterThanOrEqual(0);
    expect(addAt).toBeGreaterThan(dropAt);
    expect(checkProviders(constraint)).toEqual(providers.filter((provider) => provider !== 'blogger' && provider !== 'tumblr' && provider !== 'devto'));
    expect(checkProviders(constraint)).toEqual(providers.filter((provider) => provider !== 'blogger' && provider !== 'mastodon' && provider !== 'tumblr'));
    expect(checkProviders(constraint)).toContain('ghost');
  });

  it('updates both claim RPCs to include ghost_account_ids in the schedule payload', () => {
    for (const name of ['claim_publish_slot', 'claim_next_publish_slot']) {
      const body = functionBody(name);
      expect(body).toContain("'ghost_account_ids', s.ghost_account_ids");
    }
    expect(sql).toContain("alter function public.claim_next_publish_slot(timestamptz, interval) set statement_timeout = '30s';");
    expect(sql).toContain("alter function public.claim_publish_slot(uuid, bigint, timestamptz, interval) set statement_timeout = '30s';");
  });

  it('does not touch oauth_states because Ghost connects with an Admin API key', () => {
    expect(sql).not.toContain('oauth_states');
  });

  it('matches the schema snapshot for the added column and provider checks', () => {
    const ghostColumn = snapshot.tables.schedules?.columns?.find((column) => column.name === 'ghost_account_ids');
    expect(ghostColumn).toEqual({
      name: 'ghost_account_ids',
      type: 'text[]',
      default: "'{}'::text[]",
      notNull: true,
    });
    const expectations: Array<[table: string, constraint: string, providers: readonly string[]]> = [
      ['social_accounts', 'social_accounts_provider_check', ACCOUNT_PROVIDERS],
      ['post_metrics', 'post_metrics_provider_check', SOCIAL_PROVIDERS],
      ['post_metrics_daily', 'post_metrics_daily_provider_check', SOCIAL_PROVIDERS],
    ];
    for (const [table, constraint, providers] of expectations) {
      const value = snapshot.tables[table]?.constraints?.[constraint] ?? '';
      expect(value).toContain('provider');
      for (const provider of providers) expect(value).toContain(`'${provider}'::text`);
      expect(value).toContain("'ghost'::text");
    }
  });
});
