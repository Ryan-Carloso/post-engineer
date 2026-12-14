import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '138_retry-clears-owner-mail-claims.sql'), 'utf8');
const body = sql.slice(sql.indexOf('as $$'), sql.indexOf('$$;'));

describe('138 retry clears owner mail claims SQL', () => {
  it('replaces the retry function and keeps the attempt reset', () => {
    expect(sql).toContain('create or replace function public.retry_failed_slot(');
    expect(body).toContain('publish_attempts = 0');
  });

  it('clears the slot owner-mail claims so a manual retry cycle can mail again', () => {
    expect(body).toContain('delete from public.owner_alert_notices');
    expect(body).toContain('where user_id = p_user_id');
    expect(body).toContain("dedup_key = 'publish:' || p_slot_id::text");
    expect(body).toContain("dedup_key like 'publish:' || p_slot_id::text || ':%'");
    expect(body).toContain("dedup_key = 'publish-retry:' || p_slot_id::text");
    expect(body).toContain("dedup_key = 'publish-partial:' || p_slot_id::text");
  });

  it('strips the stale day-retry marker from preserved published outcomes', () => {
    expect(body).toContain("jsonb_agg(o - 'dayRetryUsed')");
  });

  it('clears claims only after the slot is reopened, before answering ok', () => {
    const reopened = body.indexOf('where id = p_slot_id;');
    const cleared = body.indexOf('delete from public.owner_alert_notices');
    const answered = body.indexOf("return 'ok';");
    expect(reopened).toBeGreaterThan(-1);
    expect(cleared).toBeGreaterThan(reopened);
    expect(answered).toBeGreaterThan(cleared);
  });
});
