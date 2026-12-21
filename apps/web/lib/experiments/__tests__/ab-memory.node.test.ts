import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ExperimentResultSchema, ExperimentTestSchema, type ExperimentResult, type ExperimentTest } from '@/lib/contracts/experiment-tests';
import { PERSONA_LEARNING_ITEM_MAX_LENGTH } from '@/lib/contracts/persona-personality-limits';

vi.mock('server-only', () => ({}));
const store = vi.hoisted(() => ({
  writePersonalityTestSummary: vi.fn(),
  appendPersonaLearning: vi.fn(),
}));
vi.mock('@/lib/persona-personality-store', () => store);

import { rememberTestResult, testMemoryText } from '../ab-memory';

const SUPABASE = {} as SupabaseClient;
const TEST: ExperimentTest = ExperimentTestSchema.parse({
  id: '33333333-3333-4333-8333-333333333333',
  personaId: 'persona-1',
  provider: 'youtube',
  accountId: 'UC-ana',
  variable: 'title',
  metric: 'views_lift',
  hypothesis: 'Question titles beat statements',
  variantA: { name: 'Statement', description: 'A plain statement' },
  variantB: { name: 'Question', description: 'A question' },
  thumbnailTag: null,
  targetPerVariant: 10,
  status: 'running',
  stoppedBy: null,
  queuePosition: 1,
  createdAt: '2026-12-01T00:00:00Z',
  startedAt: '2026-12-01T00:00:00Z',
  endedAt: null,
  result: null,
});

function result(label: ExperimentResult['label'], leader: ExperimentResult['leader'] = 'b'): ExperimentResult {
  const arm = { posts: 10, median: 1.1, lift: 1.1, pValue: 0.2, label: 'indicative', direction: 'above' };
  return ExperimentResultSchema.parse({
    metric: 'views_lift',
    window: '7d',
    pairs: 10,
    label,
    leader,
    pValue: 0.0215,
    difference: 0.42,
    arms: { a: { ...arm, median: 0.9 }, b: { ...arm, median: 1.32 } },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  store.writePersonalityTestSummary.mockResolvedValue('users/user-1/personas/persona-1/tests/2026-12-title-33333333-3333-4333-8333-333333333333.md');
  store.appendPersonaLearning.mockResolvedValue({ kind: 'recorded', consolidationVersion: null, version: 1 });
});

describe('testMemoryText', () => {
  it('summarises a clear result with the hypothesis, the arms, the winner, the difference and the counts', () => {
    expect(testMemoryText(TEST, result('clear'))).toBe(
      [
        'A/B test 33333333-3333-4333-8333-333333333333 finished (title, metric views_lift, 7d window): clear.',
        'Hypothesis: Question titles beat statements',
        'A "Statement": 10 posts, median 0.9. B "Question": 10 posts, median 1.32.',
        'Clear winner: B "Question", difference B-A 0.42 over 10 pairs (p=0.0215).',
      ].join('\n'),
    );
  });

  it('marks an indicative result as a hint, a no-signal result as not worth repeating and a short one as insufficient', () => {
    expect(testMemoryText(TEST, result('indicative', 'a'))).toContain('Hint only (pista), not proven: A "Statement" leads');
    expect(testMemoryText(TEST, result('no_signal', null))).toContain('No signal: difference B-A 0.42 over 10 pairs (p=0.0215). Do not repeat this same test.');
    expect(testMemoryText(TEST, result('insufficient', null))).toContain('Insufficient data');
  });

  it('stays within a learning item with the longest inputs', () => {
    const longest = { ...TEST, hypothesis: 'h'.repeat(300), variantA: { name: 'a'.repeat(80), description: 'x' }, variantB: { name: 'b'.repeat(80), description: 'y' } };
    expect(testMemoryText(longest, result('indicative')).length).toBeLessThanOrEqual(PERSONA_LEARNING_ITEM_MAX_LENGTH - 30);
  });
});

describe('rememberTestResult', () => {
  it('writes the test summary and records a clear result as a pinned learning that cites the test', async () => {
    const logger = { error: vi.fn(), warn: vi.fn() };
    await expect(rememberTestResult(SUPABASE, 'user-1', TEST, result('clear'), logger)).resolves.toBe('recorded');
    expect(store.writePersonalityTestSummary).toHaveBeenCalledWith(
      'user-1',
      'persona-1',
      '2026-12',
      'title',
      TEST.id,
      expect.stringContaining('# title test'),
    );
    expect(store.appendPersonaLearning).toHaveBeenCalledWith({
      supabase: SUPABASE,
      userId: 'user-1',
      personaId: 'persona-1',
      content: testMemoryText(TEST, result('clear')),
      pinned: true,
      dedupeKey: `A/B test ${TEST.id}`,
      reason: `A/B test ${TEST.id} learning`,
    });
  });

  it('records an indicative and a no-signal result unpinned', async () => {
    for (const label of ['indicative', 'no_signal'] as const) {
      vi.clearAllMocks();
      store.writePersonalityTestSummary.mockResolvedValue('key');
      store.appendPersonaLearning.mockResolvedValue({ kind: 'recorded', consolidationVersion: null, version: 1 });
      const logger = { error: vi.fn(), warn: vi.fn() };
      await rememberTestResult(SUPABASE, 'user-1', TEST, result(label), logger);
      expect(store.appendPersonaLearning).toHaveBeenCalledWith(expect.objectContaining({ pinned: false }));
    }
  });

  it('reports an already recorded test without adding a copy', async () => {
    store.appendPersonaLearning.mockResolvedValue({ kind: 'already_recorded' });
    const logger = { error: vi.fn(), warn: vi.fn() };
    await expect(rememberTestResult(SUPABASE, 'user-1', TEST, result('clear'), logger)).resolves.toBe('already_recorded');
  });

  it('skips with a warning when the learnings are at cap', async () => {
    store.appendPersonaLearning.mockResolvedValue({ kind: 'learnings_full', consolidationVersion: null });
    const logger = { error: vi.fn(), warn: vi.fn() };
    await expect(rememberTestResult(SUPABASE, 'user-1', TEST, result('clear'), logger)).resolves.toBe('learnings_full');
    expect(logger.warn).toHaveBeenCalledWith(
      '[experiments] learnings: at cap; the test result was not recorded',
      { userId: 'user-1', personaId: 'persona-1', experimentId: TEST.id },
    );
  });

  it('warns when the test summary write fails and still records the learning', async () => {
    store.writePersonalityTestSummary.mockRejectedValue(new Error('bucket down'));
    const logger = { error: vi.fn(), warn: vi.fn() };
    await expect(rememberTestResult(SUPABASE, 'user-1', TEST, result('clear'), logger)).resolves.toBe('recorded');
    expect(logger.warn).toHaveBeenCalledWith('[experiments] writing the test summary to R2 failed', expect.objectContaining({ error: 'bucket down' }));
  });

  it('logs and never throws when recording the learning fails', async () => {
    store.appendPersonaLearning.mockRejectedValue(new Error('conflict'));
    const logger = { error: vi.fn(), warn: vi.fn() };
    await expect(rememberTestResult(SUPABASE, 'user-1', TEST, result('clear'), logger)).resolves.toBe('failed');
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('fails without throwing when the persona is missing', async () => {
    store.appendPersonaLearning.mockResolvedValue({ kind: 'persona_not_found' });
    const logger = { error: vi.fn(), warn: vi.fn() };
    await expect(rememberTestResult(SUPABASE, 'user-1', TEST, result('clear'), logger)).resolves.toBe('failed');
    expect(logger.warn).toHaveBeenCalledWith('[experiments] the persona of the test was not found; the learning was not recorded', expect.any(Object));
  });
});
