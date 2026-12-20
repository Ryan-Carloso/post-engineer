import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fakeSupabase, opArgs, type FakeResult } from '@/app/api/persona/__tests__/fake-supabase';
import { EXPERIMENT_ASSIGNMENT_HOLD_HOURS, EXPERIMENT_QUEUE_MAX } from '@/lib/contracts/experiment-tests';
import { assignNextVariant, finishTest, listPersonaTests, queueTest, stopTest } from '../ab-tests-store';

vi.mock('server-only', () => ({}));

const ROW = {
  id: 'exp-1',
  persona_id: 'persona-1',
  provider: 'youtube',
  account_id: 'UC-ana',
  variable: 'hook',
  metric: 'retention',
  hypothesis: 'A question hook holds viewers longer',
  variant_a_name: 'Question',
  variant_a_description: 'Open with a question',
  variant_b_name: 'Statement',
  variant_b_description: 'Open with a bold statement',
  thumbnail_tag: null,
  target_per_variant: 10,
  status: 'queued',
  stopped_by: null,
  queue_position: 4,
  created_at: '2026-12-01T00:00:00Z',
  started_at: null,
  ended_at: null,
  result: null,
};
const BODY = {
  personaId: 'persona-1',
  accountId: 'UC-ana',
  variable: 'hook' as const,
  hypothesis: 'A question hook holds viewers longer',
  variantA: { name: 'Question', description: 'Open with a question' },
  variantB: { name: 'Statement', description: 'Open with a bold statement' },
  targetPerVariant: 10,
};

function client(rpcResult: FakeResult, tableResult: FakeResult = { data: ROW }) {
  const { client: base, calls } = fakeSupabase(() => tableResult);
  const rpc = vi.fn(async () => ({ data: rpcResult.data ?? null, error: rpcResult.error ?? null }));
  return { supabase: Object.assign(base, { rpc }) as unknown as SupabaseClient, rpc, calls };
}

describe('ab-tests-store', () => {
  it('queues a test with the metric of its variable and the server queue limit', async () => {
    const { supabase, rpc } = client({ data: [ROW] });
    const outcome = await queueTest(supabase, 'user-1', BODY);
    expect(outcome).toMatchObject({ kind: 'queued', test: { id: 'exp-1', metric: 'retention', variantA: { name: 'Question' } } });
    expect(rpc).toHaveBeenCalledWith('queue_experiment', expect.objectContaining({
      p_metric: 'retention',
      p_provider: 'youtube',
      p_thumbnail_tag: null,
      p_queue_max: EXPERIMENT_QUEUE_MAX,
      p_target_per_variant: 10,
    }));
  });

  it.each([
    ['PT404', 'persona_not_found'],
    ['PT422', 'account_not_bound'],
    ['PT409', 'queue_full'],
  ])('maps the queue refusal %s to %s', async (code, kind) => {
    const { supabase } = client({ error: { code, message: 'refused' } });
    await expect(queueTest(supabase, 'user-1', BODY)).resolves.toEqual({ kind });
  });

  it('throws on an unexpected queue failure or row shape', async () => {
    await expect(queueTest(client({ error: { code: '500', message: 'down' } }).supabase, 'user-1', BODY)).rejects.toThrow('experiment queue failed');
    await expect(queueTest(client({ data: [{ ...ROW, status: 'paused' }] }).supabase, 'user-1', BODY)).rejects.toThrow('unexpected shape');
  });

  it('maps the stop refusals and returns the stopped test', async () => {
    await expect(stopTest(client({ error: { code: 'PT404', message: 'x' } }).supabase, 'user-1', 'exp-1', 'owner')).resolves.toEqual({ kind: 'not_found' });
    await expect(stopTest(client({ error: { code: 'PT409', message: 'x' } }).supabase, 'user-1', 'exp-1', 'owner')).resolves.toEqual({ kind: 'ended' });
    const stopped = { ...ROW, status: 'stopped', stopped_by: 'agent', ended_at: '2026-12-02T00:00:00Z' };
    await expect(stopTest(client({ data: [stopped] }).supabase, 'user-1', 'exp-1', 'agent')).resolves.toMatchObject({ kind: 'stopped', test: { stoppedBy: 'agent' } });
  });

  it('answers whether the finish took effect', async () => {
    await expect(finishTest(client({ data: false }).supabase, 'user-1', 'exp-1', {
      metric: 'retention', window: '7d', pairs: 5, label: 'no_signal', leader: null, pValue: 1, difference: 0,
      arms: {
        a: { posts: 5, median: 50, lift: null, pValue: null, label: 'insufficient', direction: null },
        b: { posts: 5, median: 50, lift: null, pValue: null, label: 'insufficient', direction: null },
      },
    })).resolves.toBe(false);
  });

  it('hands out the assigned variant with its test details and a server hold', async () => {
    const assignment = { id: 'as-1', experiment_id: 'exp-1', arm: 'b', arm_index: 3, expires_at: '2026-12-03T00:00:00Z' };
    const { supabase, rpc } = client({ data: [assignment] }, { data: { ...ROW, status: 'running', started_at: '2026-12-01T00:00:00Z' } });
    await expect(assignNextVariant(supabase, 'user-1', 'persona-1', 'UC-ana')).resolves.toEqual({ kind: 'assigned', assignment: {
      assignmentId: 'as-1',
      experimentId: 'exp-1',
      variable: 'hook',
      arm: 'b',
      armIndex: 3,
      variant: { name: 'Statement', description: 'Open with a bold statement' },
      thumbnailTag: null,
      expiresAt: '2026-12-03T00:00:00Z',
    } });
    expect(rpc).toHaveBeenCalledWith('assign_experiment_variant', expect.objectContaining({ p_hold_hours: EXPERIMENT_ASSIGNMENT_HOLD_HOURS }));
  });

  it('answers no assignment when the server hands none out', async () => {
    await expect(assignNextVariant(client({ data: [] }).supabase, 'user-1', 'persona-1', 'UC-ana')).resolves.toEqual({ kind: 'none' });
    await expect(assignNextVariant(client({ error: { code: 'PT404', message: 'x' } }).supabase, 'user-1', 'persona-1', 'UC-ana')).resolves.toEqual({ kind: 'persona_not_found' });
    await expect(assignNextVariant(client({ error: { code: 'PT422', message: 'x' } }).supabase, 'user-1', 'persona-1', 'UC-ana')).resolves.toEqual({ kind: 'account_not_bound' });
  });

  it('lists the tests of a persona newest first within the list limit', async () => {
    const { supabase, calls } = client({}, { data: [ROW] });
    await expect(listPersonaTests(supabase, 'user-1', 'persona-1')).resolves.toHaveLength(1);
    expect(opArgs(calls[0], 'order')).toEqual([['queue_position', { ascending: false }]]);
    expect(opArgs(calls[0], 'limit')).toEqual([[50]]);
  });
});
