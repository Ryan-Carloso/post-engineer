import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { findRepoRoot } from '@/test/repo-root';
import { REQUIRED_COLUMNS } from '@/lib/schema-expectations.gen';

const repoRoot = findRepoRoot(import.meta.url);
const sql = readFileSync(
  join(repoRoot, 'supabase', 'migrations', '158_tumblr-provider.sql'),
  'utf8',
);
const readme = readFileSync(join(repoRoot, 'supabase', 'README.md'), 'utf8');
const snapshot = JSON.parse(
  readFileSync(join(repoRoot, 'supabase', 'schema.snapshot.json'), 'utf8'),
) as {
  tables: Record<
    string,
    {
      rls?: boolean;
      columns: Array<{ name: string; type: string; notNull: boolean; default: string | null }>;
      constraints?: Record<string, string>;
    }
  >;
};

const flat = sql.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').toLowerCase();

function functionBody(name: string): string {
  const marker = `create or replace function public.${name}(`;
  const start = flat.indexOf(marker);
  expect(start).toBeGreaterThanOrEqual(0);
  return flat.slice(start);
}

describe('158_tumblr-provider.sql', () => {
  it('adds the tumblr account collection and pending OAuth columns', () => {
    expect(flat).toContain('add column if not exists tumblr_account_ids text[] not null default \'{}\'');
    expect(flat).toContain('add column if not exists pending_tokens text');
    expect(flat).toContain('add column if not exists pending_blogs jsonb');
  });

  it('accepts tumblr in the social account and metrics provider checks', () => {
    expect(flat).toContain('social_accounts_provider_check');
    expect(flat).toContain("'tumblr'::text");
    expect(flat).toContain("'kick'::text");
    expect(flat).toContain("'wordpress'::text");
    expect(flat).toContain("'blogger'::text");
    expect(flat).toContain("'ghost'::text");
    expect(flat).toContain('post_metrics_provider_check');
    expect(flat).toContain('post_metrics_daily_provider_check');
    const tumblrCheckCount = (flat.match(/'tumblr'::text/g) ?? []).length;
    expect(tumblrCheckCount).toBeGreaterThanOrEqual(3);
  });

  it('rewrites both claim functions to expose tumblr_account_ids on schedules', () => {
    expect(functionBody('claim_publish_slot')).toContain(
      "'tumblr_account_ids', s.tumblr_account_ids",
    );
    expect(functionBody('claim_next_publish_slot')).toContain(
      "'tumblr_account_ids', s.tumblr_account_ids",
    );
    expect(functionBody('claim_publish_slot')).toContain(
      "'wordpress_account_ids', s.wordpress_account_ids",
    );
    expect(functionBody('claim_next_publish_slot')).toContain(
      "'wordpress_account_ids', s.wordpress_account_ids",
    );
    expect(functionBody('claim_publish_slot')).toContain(
      "'blogger_account_ids', s.blogger_account_ids",
    );
    expect(functionBody('claim_publish_slot')).toContain(
      "'ghost_account_ids', s.ghost_account_ids",
    );
    expect(functionBody('claim_next_publish_slot')).toContain(
      "'blogger_account_ids', s.blogger_account_ids",
    );
    expect(functionBody('claim_next_publish_slot')).toContain(
      "'ghost_account_ids', s.ghost_account_ids",
    );
  });

  it('creates the single-flight refresh lease table and locked-down RPCs', () => {
    expect(flat).toContain('create table if not exists public.social_token_refresh_leases');
    expect(flat).toContain('account_id uuid primary key references public.social_accounts(id) on delete cascade');
    expect(flat).toContain('alter table public.social_token_refresh_leases enable row level security');
    expect(flat).toContain('revoke all on table public.social_token_refresh_leases from anon, authenticated');
    expect(flat).toContain('grant all on table public.social_token_refresh_leases to service_role');
    expect(flat).toContain('create or replace function public.acquire_social_token_refresh_lease');
    expect(flat).toContain('create or replace function public.release_social_token_refresh_lease');
    expect(flat).toContain('security definer set search_path = public');
    for (const signature of [
      'public.acquire_social_token_refresh_lease(uuid, uuid, timestamptz, interval)',
      'public.release_social_token_refresh_lease(uuid, uuid)',
    ]) {
      expect(flat).toContain(`revoke execute on function ${signature} from public`);
      expect(flat).toContain(`revoke execute on function ${signature} from anon`);
      expect(flat).toContain(`revoke execute on function ${signature} from authenticated`);
      expect(flat).toContain(`grant execute on function ${signature} to service_role`);
    }
    expect(flat).not.toMatch(/grant execute on function public\.(acquire|release)_social_token_refresh_lease[^;]*to (anon|authenticated)/);
  });

  it('is listed in supabase/README.md', () => {
    expect(readme).toContain('158_tumblr-provider.sql');
  });
});

describe('schema snapshot and generated expectations for Tumblr', () => {
  it('includes tumblr_account_ids on schedules', () => {
    const names = snapshot.tables.schedules.columns.map((column) => column.name);
    expect(names).toContain('tumblr_account_ids');
    const column = snapshot.tables.schedules.columns.find((entry) => entry.name === 'tumblr_account_ids');
    expect(column).toMatchObject({ type: 'text[]', notNull: true, default: "'{}'::text[]" });
    expect(REQUIRED_COLUMNS.schedules).toContain('tumblr_account_ids');
  });

  it('includes pending OAuth columns on oauth_states', () => {
    const pendingTokens = snapshot.tables.oauth_states.columns.find((entry) => entry.name === 'pending_tokens');
    const pendingBlogs = snapshot.tables.oauth_states.columns.find((entry) => entry.name === 'pending_blogs');
    expect(pendingTokens).toMatchObject({ type: 'text', notNull: false });
    expect(pendingBlogs).toMatchObject({ type: 'jsonb', notNull: false });
    expect(REQUIRED_COLUMNS.oauth_states).toEqual(expect.arrayContaining(['pending_tokens', 'pending_blogs']));
  });

  it('adds tumblr to every provider check constraint', () => {
    expect(snapshot.tables.social_accounts.constraints?.social_accounts_provider_check).toContain("'tumblr'");
    expect(snapshot.tables.post_metrics.constraints?.post_metrics_provider_check).toContain("'tumblr'");
    expect(snapshot.tables.post_metrics_daily.constraints?.post_metrics_daily_provider_check).toContain("'tumblr'");
  });

  it('includes the refresh lease table with RLS and service-only grants', () => {
    const lease = snapshot.tables.social_token_refresh_leases;
    expect(lease.rls).toBe(true);
    expect(lease.columns.map((column) => column.name)).toEqual([
      'account_id',
      'lease_id',
      'acquired_at',
      'expires_at',
    ]);
    expect(lease.constraints?.social_token_refresh_leases_pkey).toBe('PRIMARY KEY (account_id)');
  });
});
