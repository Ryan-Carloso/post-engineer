import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  EXPERIMENT_ARMS,
  EXPERIMENT_ASSIGNMENT_HOLD_HOURS,
  EXPERIMENT_LIST_LIMIT,
  EXPERIMENT_METRIC_BY_VARIABLE,
  EXPERIMENT_METRICS,
  EXPERIMENT_PROVIDER,
  EXPERIMENT_QUEUE_MAX,
  EXPERIMENT_STATUSES,
  EXPERIMENT_STOPPERS,
  EXPERIMENT_VARIABLES,
  ExperimentResultSchema,
  type ExperimentAssignment,
  type ExperimentResult,
  type ExperimentStopper,
  type ExperimentTest,
  type QueueExperimentBody,
} from '@/lib/contracts/experiment-tests';
import { THUMBNAIL_TAG_KEYS } from '@/lib/contracts/thumbnail-tags';

const TestRowSchema = z.object({
  id: z.string().min(1),
  persona_id: z.string().min(1),
  provider: z.string().min(1),
  account_id: z.string().min(1),
  variable: z.enum(EXPERIMENT_VARIABLES),
  metric: z.enum(EXPERIMENT_METRICS),
  hypothesis: z.string(),
  variant_a_name: z.string(),
  variant_a_description: z.string(),
  variant_b_name: z.string(),
  variant_b_description: z.string(),
  thumbnail_tag: z.enum(THUMBNAIL_TAG_KEYS).nullable(),
  target_per_variant: z.number().int(),
  status: z.enum(EXPERIMENT_STATUSES),
  stopped_by: z.enum(EXPERIMENT_STOPPERS).nullable(),
  queue_position: z.number().int(),
  created_at: z.string(),
  started_at: z.string().nullable(),
  ended_at: z.string().nullable(),
  result: ExperimentResultSchema.nullable(),
});

type TestRow = z.infer<typeof TestRowSchema>;

const AssignmentRowSchema = z.object({
  id: z.string().min(1),
  experiment_id: z.string().min(1),
  arm: z.enum(EXPERIMENT_ARMS),
  arm_index: z.number().int(),
  expires_at: z.string(),
});

const TEST_COLUMNS =
  'id, persona_id, provider, account_id, variable, metric, hypothesis, variant_a_name, variant_a_description, variant_b_name, variant_b_description, thumbnail_tag, target_per_variant, status, stopped_by, queue_position, created_at, started_at, ended_at, result';

export type QueueOutcome =
  | { kind: 'queued'; test: ExperimentTest }
  | { kind: 'persona_not_found' }
  | { kind: 'account_not_bound' }
  | { kind: 'queue_full' };

export type AssignOutcome =
  | { kind: 'assigned'; assignment: ExperimentAssignment }
  | { kind: 'none' }
  | { kind: 'persona_not_found' }
  | { kind: 'account_not_bound' };

export type StopOutcome = { kind: 'stopped'; test: ExperimentTest } | { kind: 'not_found' } | { kind: 'ended' } | { kind: 'owner_only' };

export type DecideOutcome = { kind: 'decided'; test: ExperimentTest } | { kind: 'not_found' } | { kind: 'not_awaiting' };

const RPC_CODES = { notFound: 'PT404', unbound: 'PT422', conflict: 'PT409', ownerOnly: 'PT403' } as const;

function testFromRow(row: TestRow): ExperimentTest {
  return {
    id: row.id,
    personaId: row.persona_id,
    provider: row.provider,
    accountId: row.account_id,
    variable: row.variable,
    metric: row.metric,
    hypothesis: row.hypothesis,
    variantA: { name: row.variant_a_name, description: row.variant_a_description },
    variantB: { name: row.variant_b_name, description: row.variant_b_description },
    thumbnailTag: row.thumbnail_tag,
    targetPerVariant: row.target_per_variant,
    status: row.status,
    stoppedBy: row.stopped_by,
    queuePosition: row.queue_position,
    createdAt: row.created_at,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    result: row.result,
  };
}

function parseTests(data: unknown, what: string): ExperimentTest[] {
  const rows = z.array(TestRowSchema).safeParse(data);
  if (!rows.success) throw new Error(`${what} returned an unexpected shape: ${z.prettifyError(rows.error)}`);
  return rows.data.map(testFromRow);
}

function singleTest(data: unknown, what: string): ExperimentTest {
  const [test] = parseTests(data, what);
  if (test === undefined) throw new Error(`${what} returned no row`);
  return test;
}

export async function listPersonaTests(supabase: SupabaseClient, userId: string, personaId: string): Promise<ExperimentTest[]> {
  const { data, error } = await supabase
    .from('experiments')
    .select(TEST_COLUMNS)
    .eq('user_id', userId)
    .eq('persona_id', personaId)
    .order('queue_position', { ascending: false })
    .limit(EXPERIMENT_LIST_LIMIT);
  if (error) throw new Error(`experiment list failed: ${error.message}`);
  return parseTests(data, 'experiment list');
}

export async function listRunningTests(supabase: SupabaseClient, userId: string): Promise<ExperimentTest[]> {
  const { data, error } = await supabase
    .from('experiments')
    .select(TEST_COLUMNS)
    .eq('user_id', userId)
    .eq('status', 'running')
    .order('queue_position', { ascending: true });
  if (error) throw new Error(`running experiment read failed: ${error.message}`);
  return parseTests(data, 'running experiment read');
}

export async function loadTest(supabase: SupabaseClient, userId: string, testId: string): Promise<ExperimentTest | null> {
  const { data, error } = await supabase.from('experiments').select(TEST_COLUMNS).eq('id', testId).eq('user_id', userId).maybeSingle();
  if (error) throw new Error(`experiment read failed: ${error.message}`);
  return data === null ? null : singleTest([data], 'experiment read');
}

export async function loadTests(supabase: SupabaseClient, userId: string, testIds: readonly string[]): Promise<ExperimentTest[]> {
  if (testIds.length === 0) return [];
  const { data, error } = await supabase.from('experiments').select(TEST_COLUMNS).eq('user_id', userId).in('id', [...testIds]);
  if (error) throw new Error(`experiment read failed: ${error.message}`);
  return parseTests(data, 'experiment read');
}

export async function queueTest(supabase: SupabaseClient, userId: string, body: QueueExperimentBody): Promise<QueueOutcome> {
  const { data, error } = await supabase.rpc('queue_experiment', {
    p_user_id: userId,
    p_persona_id: body.personaId,
    p_provider: EXPERIMENT_PROVIDER,
    p_account_id: body.accountId,
    p_variable: body.variable,
    p_metric: EXPERIMENT_METRIC_BY_VARIABLE[body.variable],
    p_hypothesis: body.hypothesis,
    p_variant_a_name: body.variantA.name,
    p_variant_a_description: body.variantA.description,
    p_variant_b_name: body.variantB.name,
    p_variant_b_description: body.variantB.description,
    p_thumbnail_tag: body.thumbnailTag === undefined ? null : body.thumbnailTag,
    p_target_per_variant: body.targetPerVariant,
    p_queue_max: EXPERIMENT_QUEUE_MAX,
  });
  if (error?.code === RPC_CODES.notFound) return { kind: 'persona_not_found' };
  if (error?.code === RPC_CODES.unbound) return { kind: 'account_not_bound' };
  if (error?.code === RPC_CODES.conflict) return { kind: 'queue_full' };
  if (error) throw new Error(`experiment queue failed: ${error.message}`);
  return { kind: 'queued', test: singleTest(data, 'queue_experiment') };
}

export async function stopTest(supabase: SupabaseClient, userId: string, testId: string, stoppedBy: ExperimentStopper): Promise<StopOutcome> {
  const { data, error } = await supabase.rpc('stop_experiment', { p_user_id: userId, p_experiment_id: testId, p_stopped_by: stoppedBy });
  if (error?.code === RPC_CODES.notFound) return { kind: 'not_found' };
  if (error?.code === RPC_CODES.conflict) return { kind: 'ended' };
  if (error?.code === RPC_CODES.ownerOnly) return { kind: 'owner_only' };
  if (error) throw new Error(`experiment stop failed: ${error.message}`);
  return { kind: 'stopped', test: singleTest(data, 'stop_experiment') };
}

export async function decideTest(supabase: SupabaseClient, userId: string, testId: string, approve: boolean): Promise<DecideOutcome> {
  const { data, error } = await supabase.rpc('decide_experiment', { p_user_id: userId, p_experiment_id: testId, p_approve: approve });
  if (error?.code === RPC_CODES.notFound) return { kind: 'not_found' };
  if (error?.code === RPC_CODES.conflict) return { kind: 'not_awaiting' };
  if (error) throw new Error(`experiment decision failed: ${error.message}`);
  return { kind: 'decided', test: singleTest(data, 'decide_experiment') };
}

export async function finishTest(supabase: SupabaseClient, userId: string, testId: string, result: ExperimentResult): Promise<boolean> {
  const { data, error } = await supabase.rpc('finish_experiment', { p_user_id: userId, p_experiment_id: testId, p_result: result });
  if (error) throw new Error(`experiment finish failed: ${error.message}`);
  const finished = z.boolean().safeParse(data);
  if (!finished.success) throw new Error('finish_experiment returned an unexpected shape');
  return finished.data;
}

export async function assignNextVariant(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  accountId: string,
): Promise<AssignOutcome> {
  const { data, error } = await supabase.rpc('assign_experiment_variant', {
    p_user_id: userId,
    p_persona_id: personaId,
    p_provider: EXPERIMENT_PROVIDER,
    p_account_id: accountId,
    p_hold_hours: EXPERIMENT_ASSIGNMENT_HOLD_HOURS,
  });
  if (error?.code === RPC_CODES.notFound) return { kind: 'persona_not_found' };
  if (error?.code === RPC_CODES.unbound) return { kind: 'account_not_bound' };
  if (error) throw new Error(`experiment variant assignment failed: ${error.message}`);
  const rows = z.array(AssignmentRowSchema).safeParse(data);
  if (!rows.success) throw new Error(`assign_experiment_variant returned an unexpected shape: ${z.prettifyError(rows.error)}`);
  const [row] = rows.data;
  if (row === undefined) return { kind: 'none' };
  const test = await loadTest(supabase, userId, row.experiment_id);
  if (test === null) throw new Error('the assigned experiment disappeared');
  const variant = row.arm === 'a' ? test.variantA : test.variantB;
  return {
    kind: 'assigned',
    assignment: {
      assignmentId: row.id,
      experimentId: row.experiment_id,
      variable: test.variable,
      arm: row.arm,
      armIndex: row.arm_index,
      variant,
      thumbnailTag: test.thumbnailTag,
      expiresAt: row.expires_at,
    },
  };
}
