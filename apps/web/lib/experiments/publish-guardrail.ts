import type { MetricsWindow } from '@/lib/contracts/metrics';
import { METRICS_WINDOW_START_HOURS } from '@/lib/metrics/metrics-query';
import { COMPARISON_ROW_LIMIT } from './comparison-limits';
import type { AccountResult, PublishGuardrail } from './prompt-comparison';

const HOUR_MS = 60 * 60 * 1000;
const COUNTED_OUTCOMES = new Set(['published', 'failed', 'unknown']);

export interface FailureSource {
  promptVersionId: string | null;
  status: string;
  outcomes: unknown;
  scheduleId: string;
  slotAt: string;
  personaId: string | null;
}

export function comparisonPeriod(collectedAt: readonly string[], window: MetricsWindow): { start: string; end: string } | null {
  const times = collectedAt.flatMap((value) => {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? [] : [parsed];
  });
  if (times.length === 0) return null;
  const earliest = Math.min(...times);
  const latest = Math.max(...times);
  return {
    start: new Date(earliest - METRICS_WINDOW_START_HOURS[window] * HOUR_MS).toISOString(),
    end: new Date(latest).toISOString(),
  };
}

function outcomeStatuses(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const statuses: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item) || !('status' in item)) continue;
    if (typeof item.status !== 'string') continue;
    statuses.push(item.status);
  }
  return statuses;
}

function guardrailForPost(status: string, outcomes: readonly string[]): PublishGuardrail {
  const counted = outcomes.filter((outcome) => COUNTED_OUTCOMES.has(outcome));
  if (counted.length > 0) {
    return { failed: counted.filter((outcome) => outcome === 'failed').length, attempted: counted.length };
  }
  if (status === 'failed') return { failed: 1, attempted: 1 };
  if (status === 'published') return { failed: 0, attempted: 1 };
  return { failed: 0, attempted: 0 };
}

function inPeriod(slotAt: string, period: { start: string; end: string }): boolean {
  const time = Date.parse(slotAt);
  const start = Date.parse(period.start);
  const end = Date.parse(period.end);
  if (Number.isNaN(time) || Number.isNaN(start) || Number.isNaN(end)) return false;
  return time >= start && time <= end;
}

export function filteredFailureSources(
  rows: readonly FailureSource[],
  period: { start: string; end: string },
  personaIds: readonly string[] | null,
): FailureSource[] {
  return rows.filter((row) => {
    if (row.promptVersionId === null || !inPeriod(row.slotAt, period)) return false;
    if (personaIds === null) return true;
    return row.personaId !== null && personaIds.includes(row.personaId);
  }).slice(0, COMPARISON_ROW_LIMIT);
}

export function tallyPublishFailures(rows: readonly FailureSource[]): Map<string, PublishGuardrail> {
  const totals = new Map<string, PublishGuardrail>();
  for (const row of rows) {
    if (row.promptVersionId === null) continue;
    const tally = guardrailForPost(row.status, outcomeStatuses(row.outcomes));
    const current = totals.get(row.promptVersionId) ?? { failed: 0, attempted: 0 };
    totals.set(row.promptVersionId, {
      failed: current.failed + tally.failed,
      attempted: current.attempted + tally.attempted,
    });
  }
  return totals;
}

export function withPublishGuardrails(
  accounts: readonly AccountResult[],
  byVersion: ReadonlyMap<string, PublishGuardrail>,
): AccountResult[] {
  return accounts.map((account) => ({
    ...account,
    prompts: account.prompts.map((prompt) => ({
      ...prompt,
      publishFailures: prompt.versionId === null
        ? { failed: 0, attempted: 0 }
        : { ...(byVersion.get(prompt.versionId) ?? { failed: 0, attempted: 0 }) },
    })),
  }));
}
