import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { MetricsWindow } from '@/lib/contracts/metrics';
import { COMPARISON_ROW_LIMIT } from './comparison-limits';
import { comparePrompts, type AccountResult, type ComparedVideo, type PromptVersionFacts, type PublishGuardrail } from './prompt-comparison';
import { comparisonPeriod, scopedFailureSources, tallyPublishFailures, withPublishGuardrails, type FailureSource } from './publish-guardrail';

export interface ComparisonQuery {
  userId: string;
  window: MetricsWindow;
  personaIds: string[] | null;
}

interface ComparisonView {
  window: MetricsWindow;
  accounts: AccountResult[];
  truncated: boolean;
}

export type ComparisonOutcome = { ok: true; value: ComparisonView } | { ok: false; cause: unknown };

interface MetricsRow {
  provider: string;
  account_id: string;
  views: number | null;
  prompt_version_id: string | null;
  collected_at: string;
}

interface KeptVideo {
  video: ComparedVideo;
  collectedAt: string;
}

function toVideo(row: MetricsRow): KeptVideo | null {
  if (row.views === null || typeof row.collected_at !== 'string') return null;
  return {
    video: { provider: row.provider, accountId: row.account_id, views: row.views, promptVersionId: row.prompt_version_id },
    collectedAt: row.collected_at,
  };
}

function isSource(value: string): value is PromptVersionFacts['source'] {
  return value === 'official' || value === 'user';
}

function recordOf(item: unknown): Record<string, unknown> | null {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
  return item as Record<string, unknown>;
}

function allowedSchedules(data: unknown, personaIds: readonly string[]): Map<string, string> {
  const schedules = new Map<string, string>();
  if (!Array.isArray(data)) return schedules;
  for (const item of data) {
    const row = recordOf(item);
    if (row === null || typeof row.id !== 'string' || typeof row.persona_id !== 'string') continue;
    if (personaIds.includes(row.persona_id)) schedules.set(row.id, row.persona_id);
  }
  return schedules;
}

function failureSources(data: unknown, schedules: Map<string, string> | null): FailureSource[] {
  if (!Array.isArray(data)) return [];
  const sources: FailureSource[] = [];
  for (const item of data) {
    const row = recordOf(item);
    if (row === null || typeof row.status !== 'string' || typeof row.schedule_id !== 'string') continue;
    sources.push({
      promptVersionId: typeof row.prompt_version_id === 'string' ? row.prompt_version_id : null,
      status: row.status,
      outcomes: row.publish_outcomes,
      scheduleId: row.schedule_id,
      slotAt: typeof row.slot_at === 'string' ? row.slot_at : '',
      personaId: schedules === null ? null : (schedules.get(row.schedule_id) ?? null),
    });
  }
  return sources;
}

async function readFailureMap(
  supabase: SupabaseClient,
  query: ComparisonQuery,
  period: { start: string; end: string },
): Promise<{ ok: true; value: Map<string, PublishGuardrail> } | { ok: false; cause: unknown }> {
  let schedules: Map<string, string> | null = null;
  if (query.personaIds !== null) {
    const { data, error } = await supabase
      .from('schedules')
      .select('id, persona_id')
      .eq('user_id', query.userId)
      .in('persona_id', query.personaIds)
      .limit(COMPARISON_ROW_LIMIT + 1);
    if (error !== null) return { ok: false, cause: error };
    schedules = allowedSchedules(data, query.personaIds);
    if (schedules.size === 0) return { ok: true, value: new Map() };
  }
  let posts = supabase
    .from('scheduled_posts')
    .select('prompt_version_id, status, publish_outcomes, schedule_id, slot_at')
    .eq('user_id', query.userId)
    .gte('slot_at', period.start)
    .lte('slot_at', period.end)
    .not('prompt_version_id', 'is', null)
    .order('slot_at', { ascending: false })
    .order('id', { ascending: true });
  if (schedules !== null) posts = posts.in('schedule_id', [...schedules.keys()]);
  const { data, error } = await posts.limit(COMPARISON_ROW_LIMIT + 1);
  if (error !== null) return { ok: false, cause: error };
  return { ok: true, value: tallyPublishFailures(scopedFailureSources(failureSources(data, schedules), period, query.personaIds)) };
}

export async function readPromptComparison(supabase: SupabaseClient, query: ComparisonQuery): Promise<ComparisonOutcome> {
  if (query.personaIds !== null && query.personaIds.length === 0) {
    return { ok: true, value: { window: query.window, accounts: [], truncated: false } };
  }
  let select = supabase
    .from('post_metrics')
    .select('provider, account_id, views, prompt_version_id, collected_at')
    .eq('user_id', query.userId)
    .eq('metrics_window', query.window);
  if (query.personaIds !== null) select = select.in('persona_id', query.personaIds);
  const { data: rows, error } = await select
    .order('collected_at', { ascending: false })
    .order('id', { ascending: true })
    .limit(COMPARISON_ROW_LIMIT + 1);
  if (error !== null) return { ok: false, cause: error };
  const metricsRows: MetricsRow[] = rows ?? [];
  const truncated = metricsRows.length > COMPARISON_ROW_LIMIT;
  const kept = metricsRows
    .slice(0, COMPARISON_ROW_LIMIT)
    .map(toVideo)
    .filter((item): item is KeptVideo => item !== null);
  const videos = kept.map((item) => item.video);
  const versionIds = [...new Set(videos.map((video) => video.promptVersionId).filter((id): id is string => id !== null))];
  let versions: PromptVersionFacts[] = [];
  if (versionIds.length > 0) {
    const { data, error: versionsError } = await supabase
      .from('prompt_versions')
      .select('id, slug, title, version, source')
      .in('id', versionIds);
    if (versionsError !== null) return { ok: false, cause: versionsError };
    versions = (data ?? []).flatMap((row: { id: string; slug: string; title: string; version: number; source: string }) =>
      isSource(row.source) ? [{ versionId: row.id, slug: row.slug, title: row.title, version: row.version, source: row.source }] : [],
    );
  }
  const accounts = comparePrompts(videos, versions);
  const period = comparisonPeriod(kept.map((item) => item.collectedAt), query.window);
  if (period === null) return { ok: true, value: { window: query.window, accounts, truncated } };
  const failures = await readFailureMap(supabase, query, period);
  if (!failures.ok) return failures;
  return { ok: true, value: { window: query.window, accounts: withPublishGuardrails(accounts, failures.value), truncated } };
}
