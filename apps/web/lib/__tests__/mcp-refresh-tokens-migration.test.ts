import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';

const repoRoot = findRepoRoot(import.meta.url);
const migrationPath = join(
  repoRoot,
  'supabase',
  'migrations',
  '033_mcp-refresh-tokens.sql',
);

const grantsMigrationPath = join(repoRoot, 'supabase', 'migrations', '182_mcp-oauth-grants.sql');

const tokenRoutePath = join(
  repoRoot,
  'apps',
  'web',
  'app',
  'oauth',
  'token',
  'route.ts',
);

function readSql(): string {
  return readFileSync(migrationPath, 'utf8');
}

describe('supabase/migrations/033_mcp-refresh-tokens.sql', () => {
  it('exists and declares the allowlist table idempotently', () => {
    expect(existsSync(migrationPath)).toBe(true);
    const sql = readSql();
    expect(sql).toContain(
      'create table if not exists public.mcp_oauth_refresh_tokens',
    );
    expect(sql).toContain('jti text not null primary key');
    expect(sql).toContain('user_id uuid not null');
    expect(sql).toContain('client_id text not null');
    expect(sql).toContain('resource text not null');
    expect(sql).toContain('scope text not null');
    expect(sql).toContain('expires_at timestamptz not null');
    expect(sql).toContain('consumed_at timestamptz');
  });

  it('backfills missing columns as nullable so a populated pre-existing table survives', () => {
    const sql = readSql();
    for (const col of [
      'add column user_id uuid',
      'add column client_id text',
      'add column resource text',
      'add column scope text',
      'add column expires_at timestamptz',
      'add column consumed_at timestamptz',
    ]) {
      expect(sql).toContain(
        `execute 'alter table public.mcp_oauth_refresh_tokens ${col}';`,
      );
    }
    expect(sql).toContain(
      "execute 'alter table public.mcp_oauth_refresh_tokens add column created_at timestamptz not null default now()';",
    );
  });

  it('is service-role only: RLS on, no owner policy', () => {
    const sql = readSql();
    expect(sql).toContain(
      'alter table public.mcp_oauth_refresh_tokens enable row level security',
    );
    expect(sql).not.toContain('create policy');
  });

  it('declares register_mcp_refresh_token with the exact signature the route calls', () => {
    const sql = readSql();
    expect(sql).toContain(
      'create or replace function public.register_mcp_refresh_token',
    );
    expect(sql).toContain('p_jti text');
    expect(sql).toContain('p_user_id uuid');
    expect(sql).toContain('p_client_id text');
    expect(sql).toContain('p_resource text');
    expect(sql).toContain('p_scope text');
    expect(sql).toContain('p_expires_at timestamptz');
    expect(sql).toContain('returns void');
    expect(sql).toContain('on conflict (jti) do nothing');
  });

  it('declares rotate_mcp_refresh_token with the exact signature the route calls', () => {
    const sql = readSql();
    expect(sql).toContain(
      'create or replace function public.rotate_mcp_refresh_token',
    );
    expect(sql).toContain('p_old_jti text');
    expect(sql).toContain('p_new_jti text');
    expect(sql).toContain('p_user_id uuid');
    expect(sql).toContain('p_client_id text');
    expect(sql).toContain('p_resource text');
    expect(sql).toContain('p_scope text');
    expect(sql).toContain('p_expires_at timestamptz');
    expect(sql).toContain('returns boolean');
  });

  it('rotates atomically: consumes only a live jti, then registers the replacement', () => {
    const sql = readSql();
    expect(sql).toContain('consumed_at is null');
    expect(sql).toContain('expires_at > now()');
    expect(sql).toContain('set consumed_at = now()');
    expect(sql).toContain('return false');
    expect(sql).toContain('return true');
  });

  it('runs as the owner like the sibling service-role RPCs', () => {
    const sql = readSql();
    expect(sql).toContain('security definer');
    expect(sql).toContain('set search_path = public');
  });

  it('revokes the RPCs from public/anon/authenticated and grants them to service_role', () => {
    const sql = readSql();
    for (const fn of [
      'register_mcp_refresh_token(text, uuid, text, text, text, timestamptz)',
      'rotate_mcp_refresh_token(text, text, uuid, text, text, text, timestamptz)',
    ]) {
      expect(sql).toContain(`revoke execute on function public.${fn} from public`);
      expect(sql).toContain(`revoke execute on function public.${fn} from anon`);
      expect(sql).toContain(`revoke execute on function public.${fn} from authenticated`);
      expect(sql).toContain(`grant execute on function public.${fn} to service_role`);
    }
  });
});

describe('oauth token route call sites', () => {
  it('passes exactly the seven redeem arguments', () => {
    const src = readFileSync(tokenRoutePath, 'utf8');
    const migration = readFileSync(grantsMigrationPath, 'utf8');
    expect(src).toContain("rpc('redeem_mcp_authorization_code'");
    for (const p of [
      'p_code_jti',
      'p_user_id',
      'p_client_id',
      'p_resource',
      'p_scope',
      'p_refresh_jti',
      'p_refresh_expires_at',
    ]) {
      expect(src).toContain(`${p}:`);
      expect(migration).toMatch(new RegExp(`${p} (text|uuid|timestamptz)`));
    }
  });

  it('passes exactly the seven rotate arguments', () => {
    const src = readFileSync(tokenRoutePath, 'utf8');
    expect(src).toContain("rpc('rotate_mcp_refresh_token'");
    for (const p of [
      'p_old_jti:',
      'p_new_jti:',
      'p_user_id:',
      'p_client_id:',
      'p_resource:',
      'p_scope:',
      'p_expires_at:',
    ]) {
      expect(src).toContain(p);
    }
  });
});

describe('supabase/migrations/182_mcp-oauth-grants.sql', () => {
  const sql = readFileSync(grantsMigrationPath, 'utf8');

  it('keeps the used codes table for the service role only', () => {
    expect(sql).toContain('alter table public.mcp_oauth_used_codes enable row level security');
    expect(sql).toContain('revoke all on table public.mcp_oauth_used_codes from public, anon, authenticated');
    expect(sql).not.toContain('create policy');
  });

  it('serializes every change to the grants of one app and user', () => {
    expect(sql.match(/pg_advisory_xact_lock/g)).toHaveLength(3);
  });
});
