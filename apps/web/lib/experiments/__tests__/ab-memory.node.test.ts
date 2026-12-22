import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fakeSupabase, hasOp, opArgs, type FakeCall, type FakeResult } from '@/app/api/persona/__tests__/fake-supabase';
import { ExperimentResultSchema, ExperimentTestSchema, type ExperimentResult, type ExperimentTest } from '@/lib/contracts/experiment-tests';
import { PERSONA_MEMORY_CONTENT_MAX_LENGTH, PERSONA_MEMORY_MAX_PER_PERSONA, PERSONA_MEMORY_SOURCE_MAX_LENGTH } from '@/lib/contracts/persona-memory';
import { rememberTestResult, testMemorySource, testMemoryText } from '../ab-memory';
import { testSummaryMonth } from '../test-summary';
import { writePersonalityTestSummary } from '@/lib/persona-personality-store';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/persona-personality-store', () => ({ writePersonalityTestSummary: vi.fn(async () => undefined) }));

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

function setup(responses: { existing?: FakeResult; count?: FakeResult; insert?: FakeResult } = {}) {
  const { client, calls } = fakeSupabase((call: FakeCall) => {
    if (hasOp(call, 'insert')) return responses.insert ?? { data: null };
    const head = opArgs(call, 'select')[0]?.[1];
    if (head !== undefined) return responses.count ?? { count: 3 };
    return responses.existing ?? { data: [] };
  });
  const logger = { error: vi.fn(), warn: vi.fn() };
  return { supabase: client as unknown as SupabaseClient, calls, logger };
}

function inserted(calls: FakeCall[]): Record<string, unknown> | undefined {
  const call = calls.find((entry) => hasOp(entry, 'insert'));
  const row = call === undefined ? undefined : opArgs(call, 'insert')[0]?.[0];
  return typeof row === 'object' && row !== null ? { ...row } : undefined;
}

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

  it('stays within the memory length with the longest inputs', () => {
    const longest = { ...TEST, hypothesis: 'h'.repeat(300), variantA: { name: 'a'.repeat(80), description: 'x' }, variantB: { name: 'b'.repeat(80), description: 'y' } };
    expect(testMemoryText(longest, result('indicative')).length).toBeLessThanOrEqual(PERSONA_MEMORY_CONTENT_MAX_LENGTH);
    expect(testMemorySource(TEST.id).length).toBeLessThanOrEqual(PERSONA_MEMORY_SOURCE_MAX_LENGTH);
  });
});

describe('rememberTestResult', () => {
  it('records a clear result as a pinned learning that cites the test', async () => {
    const { supabase, calls, logger } = setup();
    await expect(rememberTestResult(supabase, 'user-1', TEST, result('clear'), logger)).resolves.toBe('recorded');
    expect(inserted(calls)).toEqual({
      persona_id: 'persona-1',
      user_id: 'user-1',
      kind: 'learning',
      content: testMemoryText(TEST, result('clear')),
      source: `experiment:${TEST.id}`,
      pinned: true,
    });
  });

  it('records an indicative and a no-signal result unpinned', async () => {
    for (const label of ['indicative', 'no_signal'] as const) {
      const { supabase, calls, logger } = setup();
      await rememberTestResult(supabase, 'user-1', TEST, result(label), logger);
      expect(inserted(calls)).toMatchObject({ pinned: false, kind: 'learning' });
    }
  });

  it('records a test once and does not archive the summary again', async () => {
    vi.mocked(writePersonalityTestSummary).mockClear();
    const { supabase, calls, logger } = setup({ existing: { data: [{ id: 'm-1' }] } });
    await expect(rememberTestResult(supabase, 'user-1', TEST, result('clear'), logger)).resolves.toBe('already_recorded');
    expect(inserted(calls)).toBeUndefined();
    expect(writePersonalityTestSummary).not.toHaveBeenCalled();
  });

  it('archives the summary only when the result is recorded', async () => {
    vi.mocked(writePersonalityTestSummary).mockClear();
    const { supabase, logger } = setup();
    await expect(rememberTestResult(supabase, 'user-1', TEST, result('clear'), logger)).resolves.toBe('recorded');
    expect(writePersonalityTestSummary).toHaveBeenCalledTimes(1);
    expect(writePersonalityTestSummary).toHaveBeenCalledWith('user-1', 'persona-1', '2026-12', 'title', TEST.id, expect.stringContaining('# title test'));
  });

  it('rejects a malformed createdAt month and still records with a warning', async () => {
    expect(() => testSummaryMonth({ ...TEST, createdAt: 'not-a-date' })).toThrow('invalid test createdAt: not-a-date');
    expect(testSummaryMonth(TEST)).toBe('2026-12');
    vi.mocked(writePersonalityTestSummary).mockClear();
    const { supabase, calls, logger } = setup();
    await expect(rememberTestResult(supabase, 'user-1', { ...TEST, createdAt: '' }, result('clear'), logger)).resolves.toBe('recorded');
    expect(inserted(calls)).toBeDefined();
    expect(writePersonalityTestSummary).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('writing the test summary to R2 failed'), expect.objectContaining({ error: 'invalid test createdAt: ' }));
  });

  it('skips with a warning when the persona memory is full, like the memory API refuses a new one', async () => {
    vi.mocked(writePersonalityTestSummary).mockClear();
    const { supabase, calls, logger } = setup({ count: { count: PERSONA_MEMORY_MAX_PER_PERSONA } });
    await expect(rememberTestResult(supabase, 'user-1', TEST, result('clear'), logger)).resolves.toBe('memory_full');
    expect(inserted(calls)).toBeUndefined();
    expect(writePersonalityTestSummary).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('memory is full'), { userId: 'user-1', personaId: 'persona-1', experimentId: TEST.id });
  });

  it('logs and never throws when the database fails', async () => {
    for (const responses of [
      { existing: { error: { code: '500', message: 'down' } } },
      { count: { error: { code: '500', message: 'down' } } },
      { count: { count: null } },
      { insert: { error: { code: '23514', message: 'bad' } } },
    ]) {
      const { supabase, logger } = setup(responses);
      await expect(rememberTestResult(supabase, 'user-1', TEST, result('clear'), logger)).resolves.toBe('failed');
      expect(logger.error).toHaveBeenCalledTimes(1);
    }
  });
});
