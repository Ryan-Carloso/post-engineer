import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { MetricsWindow } from '@/lib/contracts/metrics';
import { versionTitlesFor, type VersionTitleRow } from '@/lib/prompt-version-title';
import { buildLegacyPromptRef, parsePromptRef } from '@/lib/contracts/prompt-ref';
import { COMPARISON_ROW_LIMIT } from './comparison-limits';
import { comparePrompts, type AccountResult, type ComparedVideo, type PromptVersionFacts, type PublishGuardrail } from './prompt-comparison';
import { comparisonPeriod, filteredFailureSources, tallyPublishFailures, withPublishGuardrails, type FailureSource } from './publish-guardrail';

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
  prompt_ref: string | null;
  collected_at: string;
}

interface KeptVideo {
  video: ComparedVideo;
  collectedAt: string;
}

function effectivePromptRef(row: { prompt_ref?: unknown; prompt_version_id?: unknown }): string | null {
  if (typeof row.prompt_ref === 'string') return row.prompt_ref;
  if (typeof row.prompt_version_id === 'string') return buildLegacyPromptRef(row.prompt_version_id);
  return null;
}

function toVideo(row: MetricsRow): KeptVideo | null {
  if (row.views === null || typeof row.collected_at !== 'string') return null;
  return {
    video: { provider: row.provider, accountId: row.account_id, views: row.views, promptVersionId: effectivePromptRef(row) },
    collectedAt: row.collected_at,
  };
}

function refFacts(ref: string): PromptVersionFacts | null {
  const parsed = parsePromptRef(ref);
  if (parsed === null || parsed.kind === 'legacy' || parsed.slug === null) return null;
  return {
    versionId: ref,
    slug: parsed.slug,
    title: parsed.slug,
    version: null,
    hash: parsed.hash,
    source: parsed.kind === 'official' ? 'official' : 'user',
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
      promptVersionId: effectivePromptRef(row),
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
    .select('prompt_ref, prompt_version_id, status, publish_outcomes, schedule_id, slot_at')
    .eq('user_id', query.userId)
    .gte('slot_at', period.start)
    .lte('slot_at', period.end)
    .or('prompt_ref.not.is.null,prompt_version_id.not.is.null')
    .order('slot_at', { ascending: false })
    .order('id', { ascending: true });
  if (schedules !== null) posts = posts.in('schedule_id', [...schedules.keys()]);
  const { data, error } = await posts.limit(COMPARISON_ROW_LIMIT + 1);
  if (error !== null) return { ok: false, cause: error };
  return { ok: true, value: tallyPublishFailures(filteredFailureSources(failureSources(data, schedules), period, query.personaIds)) };
}

async function readStoredVersions(
  supabase: SupabaseClient,
  versionIds: readonly string[],
  viewerId: string,
): Promise<{ ok: true; value: PromptVersionFacts[] } | { ok: false; cause: unknown }> {
  const { data, error } = await supabase
    .from('prompt_versions')
    .select('id, slug, title, version, source, owner_id, prompt_id')
    .in('id', versionIds);
  if (error !== null) return { ok: false, cause: error };
  const rows: Array<VersionTitleRow & { id: string; version: number }> = data;
  const titles = await versionTitlesFor(supabase, rows, viewerId);
  const value = [...titles].flatMap(([row, title]) =>
    isSource(row.source)
      ? [{ versionId: buildLegacyPromptRef(row.id), slug: row.slug, title, version: row.version, hash: null, source: row.source }]
      : [],
  );
  return { ok: true, value };
}

export async function readPromptComparison(supabase: SupabaseClient, query: ComparisonQuery): Promise<ComparisonOutcome> {
  if (query.personaIds !== null && query.personaIds.length === 0) {
    return { ok: true, value: { window: query.window, accounts: [], truncated: false } };
  }
  let select = supabase
    .from('post_metrics')
    .select('provider, account_id, views, prompt_version_id, prompt_ref, collected_at')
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
  const refs = [...new Set(videos.map((video) => video.promptVersionId).filter((id): id is string => id !== null))];
  const legacyIds = refs.flatMap((ref) => {
    const parsed = parsePromptRef(ref);
    return parsed?.kind === 'legacy' && parsed.legacyVersionId !== null ? [parsed.legacyVersionId] : [];
  });
  const versions: PromptVersionFacts[] = refs.flatMap((ref) => {
    const facts = refFacts(ref);
    return facts === null ? [] : [facts];
  });
  if (legacyIds.length > 0) {
    const stored = await readStoredVersions(supabase, legacyIds, query.userId);
    if (!stored.ok) return stored;
    versions.push(...stored.value);
  }
  const accounts = comparePrompts(videos, versions);
  const period = comparisonPeriod(kept.map((item) => item.collectedAt), query.window);
  if (period === null) return { ok: true, value: { window: query.window, accounts, truncated } };
  const failures = await readFailureMap(supabase, query, period);
  if (!failures.ok) return failures;
  return { ok: true, value: { window: query.window, accounts: withPublishGuardrails(accounts, failures.value), truncated } };
}
