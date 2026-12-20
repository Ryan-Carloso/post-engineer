import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fakeSupabase, type FakeResult } from '@/app/api/persona/__tests__/fake-supabase';
import { decideTest, stopTest } from '../ab-tests-store';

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
  status: 'running',
  stopped_by: null,
  queue_position: 4,
  created_at: '2026-12-01T00:00:00Z',
  started_at: '2026-12-02T00:00:00Z',
  ended_at: null,
  result: null,
};

function client(rpcResult: FakeResult) {
  const { client: base } = fakeSupabase(() => ({ data: null }));
  const rpc = vi.fn(async () => ({ data: rpcResult.data ?? null, error: rpcResult.error ?? null }));
  return { supabase: Object.assign(base, { rpc }) as unknown as SupabaseClient, rpc };
}

describe('decideTest', () => {
  it('passes the owner decision to decide_experiment and returns the test', async () => {
    const { supabase, rpc } = client({ data: [ROW] });
    await expect(decideTest(supabase, 'user-1', 'exp-1', true)).resolves.toMatchObject({ kind: 'decided', test: { id: 'exp-1', status: 'running' } });
    expect(rpc).toHaveBeenCalledWith('decide_experiment', { p_user_id: 'user-1', p_experiment_id: 'exp-1', p_approve: true });
  });

  it('maps an unknown test and a test that is not awaiting the owner', async () => {
    await expect(decideTest(client({ error: { code: 'PT404', message: 'x' } }).supabase, 'u', 'e', false)).resolves.toEqual({ kind: 'not_found' });
    await expect(decideTest(client({ error: { code: 'PT409', message: 'x' } }).supabase, 'u', 'e', true)).resolves.toEqual({ kind: 'not_awaiting' });
  });

  it('throws on any other database error', async () => {
    await expect(decideTest(client({ error: { code: 'XX000', message: 'boom' } }).supabase, 'u', 'e', true)).rejects.toThrow('boom');
  });
});

describe('stopTest on a real-person persona', () => {
  it('reports that only the owner may stop the running test', async () => {
    await expect(stopTest(client({ error: { code: 'PT403', message: 'owner only' } }).supabase, 'u', 'e', 'agent')).resolves.toEqual({ kind: 'owner_only' });
  });
});
