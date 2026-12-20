import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fakeSupabase, opArgs, type FakeCall, type FakeResult } from '@/app/api/persona/__tests__/fake-supabase';
import { checkExperimentClaim } from '../ab-claim';

vi.mock('server-only', () => ({}));

const INPUT = { userId: 'user-1', personaId: 'persona-1', assignmentId: 'as-1', accountIds: { youtube: ['UC-ana'] } };
const ASSIGNMENT = { id: 'as-1', experiments: { persona_id: 'persona-1', provider: 'youtube', account_id: 'UC-ana', status: 'running' } };

function client(assignment: FakeResult, used: FakeResult = { data: [] }) {
  return fakeSupabase((call: FakeCall) => (call.table === 'experiment_assignments' ? assignment : used));
}

async function check(assignment: FakeResult, used?: FakeResult, input = INPUT) {
  const { client: supabase, calls } = client(assignment, used);
  const result = await checkExperimentClaim(supabase as unknown as SupabaseClient, input);
  return { result, calls };
}

describe('checkExperimentClaim', () => {
  it('accepts an open assignment of the running test for the persona and account', async () => {
    const { result, calls } = await check({ data: ASSIGNMENT });
    expect(result).toEqual({ ok: true });
    expect(opArgs(calls[0], 'eq')).toEqual([['id', 'as-1'], ['user_id', 'user-1']]);
  });

  it('accepts a lapsed assignment that carries no post yet, since evaluation cuts each arm back to the target', async () => {
    const lapsed = { ...ASSIGNMENT, expires_at: '2026-12-01T00:00:00Z' };
    const { result, calls } = await check({ data: lapsed });
    expect(result).toEqual({ ok: true });
    expect(calls.flatMap((call) => call.ops.map((op) => op.method))).not.toContain('gt');
    expect(calls.flatMap((call) => opArgs(call, 'eq'))).not.toContainEqual(expect.arrayContaining(['expires_at']));
  });

  it('answers not found for an unknown or foreign assignment', async () => {
    const { result } = await check({ data: null });
    expect(result).toMatchObject({ ok: false, status: 404, code: 'EXPERIMENT_ASSIGNMENT_NOT_FOUND' });
  });

  it('answers not found for an assignment of another persona', async () => {
    const { result } = await check({ data: { ...ASSIGNMENT, experiments: { ...ASSIGNMENT.experiments, persona_id: 'persona-2' } } });
    expect(result).toMatchObject({ ok: false, status: 404 });
  });

  it('refuses an assignment of a test that ended', async () => {
    const { result } = await check({ data: { ...ASSIGNMENT, experiments: { ...ASSIGNMENT.experiments, status: 'stopped' } } });
    expect(result).toMatchObject({ ok: false, status: 409, code: 'EXPERIMENT_ENDED' });
  });

  it('refuses a post that does not publish to the account of the test', async () => {
    const { result } = await check({ data: ASSIGNMENT }, undefined, { ...INPUT, accountIds: { youtube: ['UC-other'] } });
    expect(result).toMatchObject({ ok: false, status: 400, code: 'VALIDATION_FAILED' });
    if (result.ok) throw new Error('expected a refusal');
    expect(result.message).toContain('UC-ana');
  });

  it('refuses an assignment that already carries a post', async () => {
    const { result } = await check({ data: ASSIGNMENT }, { data: [{ id: 'post-1' }] });
    expect(result).toMatchObject({ ok: false, status: 409, code: 'EXPERIMENT_ASSIGNMENT_USED' });
  });

  it('throws when the assignment read fails', async () => {
    await expect(check({ error: { code: '500', message: 'down' } })).rejects.toThrow('experiment assignment read failed');
  });
});
