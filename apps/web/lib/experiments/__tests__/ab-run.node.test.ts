import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fakeSupabase, hasOp, opArgs, type FakeCall, type FakeResult } from '@/app/api/persona/__tests__/fake-supabase';
import { ExperimentResultSchema } from '@/lib/contracts/experiment-tests';
import { evaluateUserExperiments } from '../ab-run';

vi.mock('server-only', () => ({}));
const store = vi.hoisted(() => ({
  writePersonalityTestSummary: vi.fn(async () => 'key'),
  appendPersonaLearning: vi.fn(async () => ({ kind: 'recorded', consolidationVersion: null, version: 1 })),
}));
vi.mock('@/lib/persona-personality-store', () => store);

const USER = 'user-1';
const DEADLINE = new Date('2027-01-01T00:00:00Z');
const TEST_ROW = {
  id: 'exp-1',
  persona_id: 'persona-1',
  provider: 'youtube',
  account_id: 'UC-ana',
  variable: 'title',
  metric: 'views_lift',
  hypothesis: 'Questions beat statements',
  variant_a_name: 'Statement',
  variant_a_description: 'A plain statement title',
  variant_b_name: 'Question',
  variant_b_description: 'A question title',
  thumbnail_tag: null,
  target_per_variant: 6,
  status: 'running',
  stopped_by: null,
  queue_position: 1,
  created_at: '2026-12-01T00:00:00Z',
  started_at: '2026-12-01T00:00:00Z',
  ended_at: null,
  result: null,
};

function metricRow(postId: string, views: number | null) {
  return {
    post_id: postId,
    provider: 'youtube',
    account_id: 'UC-ana',
    external_id: `yt-${postId}`,
    metrics_window: '7d',
    views,
    likes: 1,
    comments: 0,
    average_view_percentage: 40,
    collected_at: '2026-12-15T00:00:00Z',
  };
}

const POSTS = Array.from({ length: 12 }, (_, index) => ({
  id: `post-${index}`,
  status: 'published',
  published_at: `2026-12-${String(index + 1).padStart(2, '0')}T10:00:00Z`,
  experiment_assignments: { arm: index % 2 === 0 ? 'a' : 'b' },
}));
const TEST_METRICS = POSTS.map((row, index) => metricRow(row.id, index % 2 === 0 ? 100 : 300));
const BASELINE_METRICS = [...TEST_METRICS, ...Array.from({ length: 6 }, (_, index) => metricRow(`old-${index}`, 100))];

interface Setup {
  tests?: FakeResult;
  posts?: FakeResult;
  testMetrics?: FakeResult;
  finished?: boolean;
}

function setup(options: Setup = {}) {
  const { client, calls } = fakeSupabase((call: FakeCall) => {
    if (call.table === 'experiments') return options.tests ?? { data: [TEST_ROW] };
    if (call.table === 'scheduled_posts') return options.posts ?? { data: POSTS };
    if (call.table === 'post_metrics' && hasOp(call, 'limit')) return { data: BASELINE_METRICS };
    return options.testMetrics ?? { data: TEST_METRICS };
  });
  const rpc = vi.fn(async () => ({ data: options.finished ?? true, error: null }));
  const supabase = Object.assign(client, { rpc }) as unknown as SupabaseClient;
  return { supabase, calls, rpc, logger: { error: vi.fn(), warn: vi.fn() } };
}

beforeEach(() => {
  vi.clearAllMocks();
  store.writePersonalityTestSummary.mockResolvedValue('key');
  store.appendPersonaLearning.mockResolvedValue({ kind: 'recorded', consolidationVersion: null, version: 1 });
});

describe('evaluateUserExperiments', () => {
  it('finishes a test whose arms reached the target with the result of the comparison', async () => {
    const { supabase, rpc, logger, calls } = setup();
    const report = await evaluateUserExperiments(supabase, USER, logger, DEADLINE);
    expect(report).toEqual({ running: 1, finished: 1, errors: 0, deferred: 0 });
    expect(rpc).toHaveBeenCalledWith('finish_experiment', expect.objectContaining({ p_user_id: USER, p_experiment_id: 'exp-1' }));
    const firstCall: unknown[] = rpc.mock.calls[0];
    const params = firstCall[1];
    const result = ExperimentResultSchema.parse(typeof params === 'object' && params !== null && 'p_result' in params ? params.p_result : null);
    expect(result).toMatchObject({ metric: 'views_lift', pairs: 6, label: 'clear', leader: 'b', difference: 200 });
    expect(result.arms.a).toMatchObject({ median: 100, lift: 1 });
    expect(result.arms.b).toMatchObject({ median: 300, lift: 3, direction: 'above' });
    const metricsCall = calls.find((call) => call.table === 'post_metrics' && hasOp(call, 'in'));
    expect(opArgs(metricsCall ?? { table: '', ops: [] }, 'eq')).toEqual(
      expect.arrayContaining([['metrics_window', '7d'], ['account_id', 'UC-ana'], ['provider', 'youtube']]),
    );
  });

  it('reads only the posts linked to an assignment of the test, never the open or lapsed assignments', async () => {
    const { supabase, logger, calls } = setup();
    await evaluateUserExperiments(supabase, USER, logger, DEADLINE);
    expect(calls.some((call) => call.table === 'experiment_assignments')).toBe(false);
    const postsCall = calls.find((call) => call.table === 'scheduled_posts');
    expect(opArgs(postsCall ?? { table: '', ops: [] }, 'select')).toEqual([['id, status, published_at, experiment_assignments!inner(arm)']]);
    expect(opArgs(postsCall ?? { table: '', ops: [] }, 'eq')).toEqual([['user_id', USER], ['experiment_assignments.experiment_id', 'exp-1']]);
  });

  it('fails a test whose linked posts come back without their arm', async () => {
    const posts = POSTS.map(({ experiment_assignments: _arm, ...row }) => row);
    const { supabase, logger, rpc } = setup({ posts: { data: posts } });
    await expect(evaluateUserExperiments(supabase, USER, logger, DEADLINE)).resolves.toEqual({ running: 1, finished: 0, errors: 1, deferred: 0 });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('records the finished result in the persona Learnings section', async () => {
    const { supabase, logger } = setup();
    await evaluateUserExperiments(supabase, USER, logger, DEADLINE);
    expect(store.appendPersonaLearning).toHaveBeenCalledWith(expect.objectContaining({
      userId: USER,
      personaId: 'persona-1',
      pinned: true,
      dedupeKey: 'A/B test exp-1',
    }));
  });

  it('keeps the test finished when recording it in Learnings fails', async () => {
    store.appendPersonaLearning.mockRejectedValueOnce(new Error('conflict'));
    const { supabase, logger } = setup();
    await expect(evaluateUserExperiments(supabase, USER, logger, DEADLINE)).resolves.toEqual({ running: 1, finished: 1, errors: 0, deferred: 0 });
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('persona learnings failed'), expect.any(Error), expect.objectContaining({ experimentId: 'exp-1' }));
  });

  it('records nothing when another run already finished the test', async () => {
    const { supabase, logger } = setup({ finished: false });
    await evaluateUserExperiments(supabase, USER, logger, DEADLINE);
    expect(store.appendPersonaLearning).not.toHaveBeenCalled();
  });

  it('leaves a test running while an arm still lacks measured posts', async () => {
    const { supabase, rpc, logger } = setup({ testMetrics: { data: TEST_METRICS.slice(0, 11) } });
    await expect(evaluateUserExperiments(supabase, USER, logger, DEADLINE)).resolves.toEqual({ running: 1, finished: 0, errors: 0, deferred: 0 });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('does not count a published post whose 7d row lacks the metric of the test, the same rule that reopens its arm', async () => {
    const testMetrics = TEST_METRICS.map((row, index) => (index === 11 ? { ...row, views: null } : row));
    const { supabase, rpc, logger } = setup({ testMetrics: { data: testMetrics } });
    await expect(evaluateUserExperiments(supabase, USER, logger, DEADLINE)).resolves.toEqual({ running: 1, finished: 0, errors: 0, deferred: 0 });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('ignores linked posts that are not published yet', async () => {
    const posts = POSTS.map((row, index) => (index === 11 ? { ...row, status: 'ready', published_at: null } : row));
    const { supabase, rpc, logger } = setup({ posts: { data: posts } });
    await evaluateUserExperiments(supabase, USER, logger, DEADLINE);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('counts a test that ended meanwhile as not finished by this run', async () => {
    const { supabase, logger } = setup({ finished: false });
    await expect(evaluateUserExperiments(supabase, USER, logger, DEADLINE)).resolves.toEqual({ running: 1, finished: 0, errors: 0, deferred: 0 });
  });

  it('logs a failing test and goes on with the others', async () => {
    const { supabase, logger, rpc } = setup({
      tests: { data: [TEST_ROW, { ...TEST_ROW, id: 'exp-2', account_id: 'UC-two', queue_position: 2 }] },
      posts: { error: { code: '500', message: 'down' } },
    });
    await expect(evaluateUserExperiments(supabase, USER, logger, DEADLINE)).resolves.toEqual({ running: 2, finished: 0, errors: 2, deferred: 0 });
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('test evaluation failed'), expect.any(Error), { userId: USER, experimentId: 'exp-1' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('defers every test once the fire deadline has passed', async () => {
    const { supabase, logger, rpc } = setup({
      tests: { data: [TEST_ROW, { ...TEST_ROW, id: 'exp-2', queue_position: 2 }] },
    });
    const past = new Date('2026-12-01T00:00:00Z');
    await expect(
      evaluateUserExperiments(supabase, USER, logger, past, () => new Date('2026-12-02T00:00:00Z')),
    ).resolves.toEqual({ running: 2, finished: 0, errors: 0, deferred: 2 });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('fails loudly when the running tests cannot be read', async () => {
    const { supabase, logger } = setup({ tests: { error: { code: '500', message: 'down' } } });
    await expect(evaluateUserExperiments(supabase, USER, logger, DEADLINE)).rejects.toThrow('running experiment read failed');
  });
});
