import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { DailyAttempt, DailySnapshotRow, DailySummary } from './daily-snapshots';

const SNAPSHOT_KEY = 'post_id,provider,external_id';

export async function saveDailyDiagnostics(
  supabase: SupabaseClient,
  owner: string,
  rows: readonly DailySnapshotRow[],
  attempts: readonly DailyAttempt[],
  summaries: readonly DailySummary[],
  fetchedAt: Date,
): Promise<void> {
  const readings = rows.map(({ target, counters }) => ({
    post_id: target.postId,
    user_id: owner,
    provider: target.provider,
    account_id: target.accountId,
    external_id: target.externalId,
    views: counters.views,
    likes: counters.likes,
    comments: counters.comments,
    saves: counters.saves,
  }));
  const day = fetchedAt.toISOString().slice(0, 10);
  if (readings.length > 0) {
    const { error } = await supabase.from('post_metrics_snapshots')
      .upsert(readings.map((reading) => ({ ...reading, day })), { onConflict: `${SNAPSHOT_KEY},day` });
    if (error) throw new Error(`daily snapshots write failed: ${error.message}`);
    const { error: latestError } = await supabase.from('post_metrics_latest')
      .upsert(readings.map((reading) => ({
        ...reading,
        fetched_at: fetchedAt.toISOString(),
        last_attempt_at: fetchedAt.toISOString(),
        last_attempt_reason: reading.views === null ? 'not_reported' : null,
      })), { onConflict: SNAPSHOT_KEY });
    if (latestError) throw new Error(`latest counts write failed: ${latestError.message}`);
  }
  if (attempts.length > 0) {
    const { error: attemptError } = await supabase.from('post_metrics_latest').upsert(
      attempts.map(({ target, reason }) => ({
        post_id: target.postId,
        user_id: owner,
        provider: target.provider,
        account_id: target.accountId,
        external_id: target.externalId,
        last_attempt_at: fetchedAt.toISOString(),
        last_attempt_reason: reason,
      })),
      { onConflict: SNAPSHOT_KEY },
    );
    if (attemptError) throw new Error(`latest attempt write failed: ${attemptError.message}`);
  }
  const { error: summaryError } = await supabase.from('metrics_daily_summaries').insert(
    summaries.map((summary) => ({
      user_id: owner,
      provider: summary.provider,
      run_at: fetchedAt.toISOString(),
      expected: summary.expected,
      read_counters: summary.readCounters,
      views_reported: summary.viewsReported,
      views_zero: summary.viewsZero,
      failed_by_reason: summary.failedByReason,
      unresolved: summary.unresolved,
      truncated: summary.truncated,
      duration_ms: summary.durationMs,
    })),
  );
  if (summaryError) throw new Error(`daily summary write failed: ${summaryError.message}`);
}

export async function lastDailySummaryAt(supabase: SupabaseClient, owner: string): Promise<Date | null> {
  const { data, error } = await supabase
    .from('metrics_daily_summaries')
    .select('run_at')
    .eq('user_id', owner)
    .order('run_at', { ascending: false })
    .limit(1);
  if (error) throw new Error(`daily summary lookup failed: ${error.message}`);
  const row = Array.isArray(data) ? data[0] as { run_at?: unknown } | undefined : undefined;
  if (row === undefined || typeof row.run_at !== 'string') return null;
  const at = new Date(row.run_at);
  return Number.isNaN(at.getTime()) ? null : at;
}
