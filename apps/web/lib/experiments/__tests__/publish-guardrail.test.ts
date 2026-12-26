import { describe, expect, it } from 'vitest';
import { COMPARISON_ROW_LIMIT } from '../comparison-limits';
import { comparePrompts, type PromptVersionFacts } from '../prompt-comparison';
import {
  comparisonPeriod,
  filteredFailureSources,
  tallyPublishFailures,
  withPublishGuardrails,
  type FailureSource,
} from '../publish-guardrail';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const PERIOD = { start: '2026-06-01T12:00:00.000Z', end: '2026-06-08T12:00:00.000Z' };
const INSIDE = '2026-06-02T12:00:00.000Z';

const VERSIONS: PromptVersionFacts[] = [
  { versionId: A, slug: 'calm-hook', title: 'Calm hook', version: 2, hash: null, source: 'user' },
];

function source(overrides: Partial<FailureSource> = {}): FailureSource {
  return {
    promptVersionId: A,
    status: 'failed',
    outcomes: [],
    scheduleId: 's-1',
    slotAt: INSIDE,
    personaId: 'p-1',
    ...overrides,
  };
}

describe('comparisonPeriod', () => {
  it('opens one metrics window before the earliest collection and closes at the latest', () => {
    expect(comparisonPeriod(['2026-06-08T12:00:00.000Z'], '7d')).toEqual({
      start: '2026-06-01T12:00:00.000Z',
      end: '2026-06-08T12:00:00.000Z',
    });
    expect(comparisonPeriod(['not-a-date', '2026-06-08T12:00:00.000Z', '2026-06-10T00:00:00.000Z'], '3d')).toEqual({
      start: '2026-06-05T12:00:00.000Z',
      end: '2026-06-10T00:00:00.000Z',
    });
    const start = comparisonPeriod(['2026-06-29T00:00:00.000Z'], '28d')?.start;
    expect(start).toBe('2026-06-01T00:00:00.000Z');
  });

  it('is null when no collection time parses', () => {
    expect(comparisonPeriod([], '7d')).toBeNull();
    expect(comparisonPeriod(['later'], '7d')).toBeNull();
  });
});

describe('filteredFailureSources', () => {
  it('keeps one persona, the period, and the comparison cap', () => {
    const rows = [
      source(),
      source({ scheduleId: 's-2', personaId: 'p-2' }),
      source({ scheduleId: 's-3', personaId: null }),
      source({ slotAt: '2020-01-01T00:00:00.000Z' }),
      source({ promptVersionId: null }),
      source({ slotAt: 'not-a-date' }),
    ];
    expect(filteredFailureSources(rows, PERIOD, ['p-1']).map((row) => row.scheduleId)).toEqual(['s-1']);
    expect(filteredFailureSources(rows, PERIOD, null)).toHaveLength(3);
    const capped = filteredFailureSources(
      Array.from({ length: COMPARISON_ROW_LIMIT + 1 }, () => source()),
      PERIOD,
      null,
    );
    expect(capped).toHaveLength(COMPARISON_ROW_LIMIT);
  });
});

describe('tallyPublishFailures', () => {
  it('counts finished outcomes, and a post with none only when it published or failed', () => {
    const totals = tallyPublishFailures([
      source({ outcomes: [{ status: 'published' }, { status: 'failed' }, { status: 'in_progress' }] }),
      source({ promptVersionId: B, status: 'published', outcomes: [] }),
      source({ status: 'failed', outcomes: [] }),
      source({ status: 'cancelled', outcomes: [] }),
      source({ status: 'failed', outcomes: [{ status: 'unknown' }] }),
      source({ status: 'failed', outcomes: 'nope' }),
      source({ promptVersionId: null, status: 'failed' }),
    ]);
    expect(totals.get(A)).toEqual({ failed: 3, attempted: 5 });
    expect(totals.get(B)).toEqual({ failed: 0, attempted: 1 });
  });

  it('does not add the post again when its outcomes already say what happened', () => {
    const totals = tallyPublishFailures([
      source({ status: 'failed', outcomes: [{ status: 'published' }, { status: 'failed' }] }),
    ]);
    expect(totals.get(A)).toEqual({ failed: 1, attempted: 2 });
  });
});

describe('withPublishGuardrails', () => {
  it('attaches a version tally and leaves the no-prompt group at zero', () => {
    const accounts = comparePrompts(
      [
        { provider: 'youtube', accountId: 'yt-1', views: 10, promptVersionId: A },
        { provider: 'youtube', accountId: 'yt-1', views: 4, promptVersionId: null },
      ],
      VERSIONS,
    );
    const seeded = accounts.map((account) => ({
      ...account,
      prompts: account.prompts.map((prompt) => (
        prompt.versionId === null ? { ...prompt, publishFailures: { failed: 9, attempted: 9 } } : prompt
      )),
    }));
    const [account] = withPublishGuardrails(seeded, new Map([[A, { failed: 2, attempted: 5 }]]));
    expect(account?.prompts.find((prompt) => prompt.versionId === A)?.publishFailures).toEqual({ failed: 2, attempted: 5 });
    expect(account?.prompts.find((prompt) => prompt.versionId === null)?.publishFailures).toEqual({ failed: 0, attempted: 0 });
    expect(account?.prompts.find((prompt) => prompt.versionId === B)?.publishFailures).toBeUndefined();
  });
});
