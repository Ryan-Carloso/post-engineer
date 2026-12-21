import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '159_devto_provider.sql'), 'utf8');
const baseSql = readFileSync(join(root, 'supabase', 'migrations', '158_tumblr-provider.sql'), 'utf8');
const readme = readFileSync(join(root, 'supabase', 'README.md'), 'utf8');

interface SnapshotColumn {
  name: string;
  type: string;
  default: string | null;
  notNull: boolean;
}

interface SnapshotTable {
  columns: SnapshotColumn[];
  constraints: Record<string, string>;
}

interface Snapshot {
  tables: Record<string, SnapshotTable>;
}

const snapshot = JSON.parse(
  readFileSync(join(root, 'supabase', 'schema.snapshot.json'), 'utf8'),
) as Snapshot;

function checkProviders(constraint: string): string[] {
  const start = sql.indexOf(`add constraint ${constraint}`);
  expect(start, `${constraint} must be added`).toBeGreaterThanOrEqual(0);
  const match = /check \(provider in \(([^)]*)\)\)/.exec(sql.slice(start));
  if (match === null) throw new Error(`${constraint} must declare a provider list`);
  return match[1].split(',').map((entry) => entry.trim().replace(/^'|'$/g, ''));
}

function functionBody(migration: string, name: string): string {
  const start = migration.indexOf(`create or replace function public.${name}(`);
  if (start < 0) throw new Error(`${name} is not defined`);
  const bodyStart = migration.indexOf('as $$', start);
  const bodyEnd = migration.indexOf('$$;', bodyStart);
  if (bodyStart < 0 || bodyEnd < 0) throw new Error(`${name} has no dollar-quoted body`);
  return migration.slice(bodyStart + 'as $$'.length, bodyEnd);
}

function bodyWithoutDevto(body: string): string {
  return body
    .split('\n')
    .filter((line) => !line.includes("'devto_account_ids', s.devto_account_ids,"))
    .join('\n');
}

describe('supabase/migrations/159_devto_provider.sql', () => {
  it('adds schedules.devto_account_ids idempotently with an empty default', () => {
    expect(sql).toContain("add column if not exists devto_account_ids text[] not null default '{}'");
    const column = snapshot.tables.schedules?.columns.find((c) => c.name === 'devto_account_ids');
    expect(column).toEqual({
      name: 'devto_account_ids',
      type: 'text[]',
      default: "'{}'::text[]",
      notNull: true,
    });
  });

  it.each([
    'social_accounts_provider_check',
    'post_metrics_provider_check',
    'post_metrics_daily_provider_check',
  ])('drops %s before re-adding it', (constraint) => {
    const dropAt = sql.indexOf(`drop constraint if exists ${constraint}`);
    const addAt = sql.indexOf(`add constraint ${constraint}`);
    expect(dropAt).toBeGreaterThanOrEqual(0);
    expect(dropAt).toBeLessThan(addAt);
  });

  it('keeps tumblr, ghost, wordpress, blogger, mastodon and kick and adds devto to the social accounts check', () => {
    expect(checkProviders('social_accounts_provider_check')).toEqual([
      'youtube',
      'instagram',
      'bluesky',
      'linkedin',
      'threads',
      'facebook',
      'pinterest',
      '3speak',
      'rumble',
      'fanvue',
      'telegram',
      'tumblr',
      'ghost',
      'wordpress',
      'blogger',
      'mastodon',
      'devto',
      'kick',
    ]);
  });

  it.each(['post_metrics_provider_check', 'post_metrics_daily_provider_check'])(
    'adds devto to %s without kick',
    (constraint) => {
      const providers = checkProviders(constraint);
      expect(providers).toContain('devto');
      expect(providers).not.toContain('kick');
      expect(providers).toHaveLength(17);
    },
  );

  it('is reflected in the schema snapshot with kick preserved', () => {
    expect(snapshot.tables.social_accounts?.constraints.social_accounts_provider_check).toContain("'kick'::text");
    expect(snapshot.tables.social_accounts?.constraints.social_accounts_provider_check).toContain("'tumblr'::text");
    expect(snapshot.tables.social_accounts?.constraints.social_accounts_provider_check).toContain("'ghost'::text");
    expect(snapshot.tables.social_accounts?.constraints.social_accounts_provider_check).toContain("'wordpress'::text");
    expect(snapshot.tables.social_accounts?.constraints.social_accounts_provider_check).toContain("'blogger'::text");
    expect(snapshot.tables.social_accounts?.constraints.social_accounts_provider_check).toContain("'mastodon'::text");
    expect(snapshot.tables.social_accounts?.constraints.social_accounts_provider_check).toContain("'devto'::text");
    expect(snapshot.tables.post_metrics?.constraints.post_metrics_provider_check).toContain("'devto'::text");
    expect(snapshot.tables.post_metrics_daily?.constraints.post_metrics_daily_provider_check).toContain("'devto'::text");
  });

  it.each(['claim_publish_slot', 'claim_next_publish_slot'])(
    'recreates %s from migration 158 with only the devto column added',
    (name) => {
      const current = functionBody(sql, name);
      const previous = functionBody(baseSql, name);
      const devtoLines = current
        .split('\n')
        .filter((line) => line.includes("'devto_account_ids', s.devto_account_ids,"));
      expect(devtoLines).toHaveLength(1);
      expect(bodyWithoutDevto(current)).toBe(previous);
    },
  );

  it('keeps the 30s statement timeout and the service-role-only grants', () => {
    expect(sql).toContain("alter function public.claim_next_publish_slot(timestamptz, interval) set statement_timeout = '30s';");
    expect(sql).toContain("alter function public.claim_publish_slot(uuid, bigint, timestamptz, interval) set statement_timeout = '30s';");
    for (const role of ['public', 'anon', 'authenticated']) {
      expect(sql).toMatch(new RegExp(`revoke execute on function public\\.claim_publish_slot\\(uuid, bigint, timestamptz, interval\\) from ${role};`));
      expect(sql).toMatch(new RegExp(`revoke execute on function public\\.claim_next_publish_slot\\(timestamptz, interval\\) from ${role};`));
    }
    expect(sql).toContain('grant execute on function public.claim_publish_slot(uuid, bigint, timestamptz, interval) to service_role;');
    expect(sql).toContain('grant execute on function public.claim_next_publish_slot(timestamptz, interval) to service_role;');
  });

  it('is listed in supabase/README.md', () => {
    expect(readme).toContain('`migrations/159_devto_provider.sql`');
  });
});
