import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '152_retry-parked-slot.sql'), 'utf8');
const body = sql.slice(sql.indexOf('as $$'), sql.indexOf('$$;'));

describe('152 retry parked slot SQL', () => {
  it('replaces the retry function and accepts a publishing slot parked past the attempt lease', () => {
    expect(sql).toContain('create or replace function public.retry_failed_slot(');
    expect(body).toContain("v_status = 'publishing'");
    expect(body).toContain("interval '30 minutes'");
  });

  it('requires every outcome published or retrying with a future retry time', () => {
    expect(body).toContain("o ->> 'status' = 'retrying'");
    expect(body).toContain("o ->> 'retryAt'");
  });

  it('cancels the scheduled automatic retry when the manual retry reopens the slot', () => {
    expect(body).toContain('publish_not_before = p_now');
    expect(body).toContain('publish_attempts = 0');
    expect(body).toContain("jsonb_agg(o - 'dayRetryUsed')");
  });
});
