import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { EXPERIMENT_ARMS, EXPERIMENT_METRIC_WINDOW, EXPERIMENT_PROVIDER, type ExperimentTest } from '@/lib/contracts/experiment-tests';
import { PERSONA_CONTEXT_LIFT_BASELINE_POSTS, PERSONA_CONTEXT_METRIC_ROW_CAP } from '@/lib/contracts/persona-memory';
import { CONTEXT_METRIC_COLUMNS, ContextMetricRowSchema, totalsByPost, type ContextMetricRow } from '@/lib/persona-context-metrics';
import { evaluateTest, type AccountBaseline, type MeasuredTestPost } from './ab-evaluate';
import { finishTest, listRunningTests } from './ab-tests-store';
import { rememberTestResult, type TestMemoryLogger } from './ab-memory';

export interface ExperimentRunReport {
  running: number;
  finished: number;
  errors: number;
  deferred: number;
}

type ExperimentRunLogger = TestMemoryLogger;

const LinkedPostRowSchema = z.object({
  id: z.string().min(1),
  status: z.string().min(1),
  published_at: z.string().nullable(),
  experiment_assignments: z.object({ arm: z.enum(EXPERIMENT_ARMS) }),
});

interface LinkedPost {
  id: string;
  arm: MeasuredTestPost['arm'];
  publishedAt: string | null;
}

export async function linkedPosts(supabase: SupabaseClient, userId: string, testId: string): Promise<LinkedPost[]> {
  const posts = await supabase
    .from('scheduled_posts')
    .select('id, status, published_at, experiment_assignments!inner(arm)')
    .eq('user_id', userId)
    .eq('experiment_assignments.experiment_id', testId);
  if (posts.error) throw new Error(`experiment post read failed: ${posts.error.message}`);
  const parsedPosts = z.array(LinkedPostRowSchema).safeParse(posts.data);
  if (!parsedPosts.success) throw new Error(`experiment posts returned an unexpected shape: ${z.prettifyError(parsedPosts.error)}`);
  return parsedPosts.data.map((row) => ({
    id: row.id,
    arm: row.experiment_assignments.arm,
    publishedAt: row.status === 'published' ? row.published_at : null,
  }));
}

function parseMetricRows(result: { data: unknown; error: { message: string } | null }, what: string): ContextMetricRow[] {
  if (result.error) throw new Error(`${what} read failed: ${result.error.message}`);
  const rows = z.array(ContextMetricRowSchema).safeParse(result.data);
  if (!rows.success) throw new Error(`${what} returned an unexpected shape: ${z.prettifyError(rows.error)}`);
  return rows.data;
}

async function testPostMetrics(supabase: SupabaseClient, userId: string, test: ExperimentTest, postIds: string[]): Promise<ContextMetricRow[]> {
  if (postIds.length === 0) return [];
  const result = await supabase
    .from('post_metrics')
    .select(CONTEXT_METRIC_COLUMNS)
    .eq('user_id', userId)
    .eq('provider', EXPERIMENT_PROVIDER)
    .eq('account_id', test.accountId)
    .eq('metrics_window', EXPERIMENT_METRIC_WINDOW)
    .in('post_id', postIds);
  return parseMetricRows(result, 'experiment metrics');
}

async function accountBaseline(supabase: SupabaseClient, userId: string, test: ExperimentTest, excluded: ReadonlySet<string>): Promise<AccountBaseline> {
  const result = await supabase
    .from('post_metrics')
    .select(CONTEXT_METRIC_COLUMNS)
    .eq('user_id', userId)
    .eq('provider', EXPERIMENT_PROVIDER)
    .eq('account_id', test.accountId)
    .eq('metrics_window', EXPERIMENT_METRIC_WINDOW)
    .order('collected_at', { ascending: false })
    .order('id', { ascending: true })
    .limit(PERSONA_CONTEXT_METRIC_ROW_CAP);
  const rows = parseMetricRows(result, 'experiment baseline').filter((row) => !excluded.has(row.post_id));
  const totals = [...totalsByPost(rows).values()].slice(0, PERSONA_CONTEXT_LIFT_BASELINE_POSTS);
  return {
    views: totals.flatMap((total) => (total.views === null ? [] : [total.views])),
    retention: totals.flatMap((total) => (total.averageViewPercentage === null ? [] : [total.averageViewPercentage])),
  };
}

async function evaluateOne(supabase: SupabaseClient, userId: string, test: ExperimentTest, logger: ExperimentRunLogger): Promise<boolean> {
  const linked = await linkedPosts(supabase, userId, test.id);
  const published = linked.flatMap((post) => (post.publishedAt === null ? [] : [{ ...post, publishedAt: post.publishedAt }]));
  const metrics = totalsByPost(await testPostMetrics(supabase, userId, test, published.map((post) => post.id)));
  const measured: MeasuredTestPost[] = published.flatMap((post) => {
    const total = metrics.get(post.id);
    if (total === undefined) return [];
    return [{ postId: post.id, arm: post.arm, publishedAt: post.publishedAt, views: total.views, retention: total.averageViewPercentage }];
  });
  const baseline = await accountBaseline(supabase, userId, test, new Set(linked.map((post) => post.id)));
  const result = evaluateTest(test, measured, baseline);
  if (result === null) return false;
  const finished = await finishTest(supabase, userId, test.id, result);
  if (finished) await rememberTestResult(supabase, userId, test, result, logger);
  return finished;
}

export async function evaluateUserExperiments(
  supabase: SupabaseClient,
  userId: string,
  logger: ExperimentRunLogger,
  deadline: Date,
  now: () => Date = () => new Date(),
): Promise<ExperimentRunReport> {
  const running = await listRunningTests(supabase, userId);
  const report: ExperimentRunReport = { running: running.length, finished: 0, errors: 0, deferred: 0 };
  for (const test of running) {
    if (now().getTime() >= deadline.getTime()) {
      report.deferred += 1;
      continue;
    }
    try {
      if (await evaluateOne(supabase, userId, test, logger)) report.finished += 1;
    } catch (error) {
      report.errors += 1;
      logger.error('[experiments] test evaluation failed; the next metrics fire retries', error, { user_id: userId, experimentId: test.id });
    }
  }
  return report;
}
