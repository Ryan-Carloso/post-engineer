import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import { METRICS_NULL_REASONS } from '@/lib/metrics/snapshot-failure';

interface Snapshot {
  tables: Record<string, {
    rls: boolean;
    columns: { name: string; type: string; default: string | null; notNull: boolean }[];
    constraints: Record<string, string>;
    policies: Record<string, unknown>;
  }>;
}

const root = findRepoRoot(import.meta.url);
const migration = readFileSync(join(root, 'supabase/migrations/196_metrics-daily-diagnostics.sql'), 'utf8');
const snapshot = JSON.parse(readFileSync(join(root, 'supabase/schema.snapshot.json'), 'utf8')) as Snapshot;
const readme = readFileSync(join(root, 'supabase/README.md'), 'utf8');

describe('metrics daily diagnostics migration', () => {
  it('persists the last attempt per target with the closed reason taxonomy', () => {
    expect(migration).toContain('add column if not exists last_attempt_at timestamptz');
    expect(migration).toContain('add column if not exists last_attempt_reason text');
    for (const reason of METRICS_NULL_REASONS) {
      expect(migration).toContain(`'${reason}'`);
    }
    expect(migration).not.toContain("'budget_truncated'");
    const columns = snapshot.tables.post_metrics_latest.columns;
    expect(columns.find((column) => column.name === 'last_attempt_at')).toEqual({
      name: 'last_attempt_at', type: 'timestamp with time zone', default: null, notNull: false,
    });
    expect(columns.find((column) => column.name === 'last_attempt_reason')).toEqual({
      name: 'last_attempt_reason', type: 'text', default: null, notNull: false,
    });
    const check = snapshot.tables.post_metrics_latest.constraints
      .post_metrics_latest_last_attempt_reason_check;
    for (const reason of METRICS_NULL_REASONS) {
      expect(check).toContain(`'${reason}'::text`);
    }
  });

  it('stores one reconciled summary per run and provider behind owner RLS', () => {
    const table = snapshot.tables.metrics_daily_summaries;
    expect(table.rls).toBe(true);
    expect(table.columns.map((column) => column.name)).toEqual([
      'id', 'user_id', 'provider', 'run_at', 'expected', 'read_counters',
      'views_reported', 'views_zero', 'failed_by_reason', 'unresolved',
      'truncated', 'duration_ms',
    ]);
    expect(Object.keys(table.policies).sort()).toEqual([
      'metrics_daily_summaries_require_active_session',
      'metrics_daily_summaries_select_own',
    ]);
  });

  it('is listed in the supabase README', () => {
    expect(readme).toContain('`migrations/196_metrics-daily-diagnostics.sql`');
  });
});
