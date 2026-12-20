import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fakeSupabase, opArgs, type FakeCall, type FakeResult } from '@/app/api/persona/__tests__/fake-supabase';
import {
  decideProposal,
  insertProposal,
  listPendingProposals,
  loadProposal,
  loadProposalPersona,
  testEvidencePostIds,
} from '../persona-bible-proposals-store';

vi.mock('server-only', () => ({}));

const ROW = {
  id: 'prop-1',
  persona_id: 'persona-1',
  experiment_id: 'exp-1',
  changes: { tone: 'warm' },
  layer: 'style',
  status: 'pending',
  reason: 'A/B test exp-1: "B" won (clear)',
  decided_by: null,
  applied_version: null,
  created_at: '2026-12-11T00:00:00Z',
  decided_at: null,
};

function client(rpcResult: FakeResult, resolve: (call: FakeCall) => FakeResult = () => ({ data: ROW })) {
  const { client: base, calls } = fakeSupabase(resolve);
  const rpc = vi.fn(async () => ({ data: rpcResult.data ?? null, error: rpcResult.error ?? null }));
  return { supabase: Object.assign(base, { rpc }) as unknown as SupabaseClient, rpc, calls };
}

const PROPOSAL = { personaId: 'persona-1', experimentId: 'exp-1', changes: { tone: 'warm' }, layer: 'style' as const, reason: 'r' };

describe('insertProposal', () => {
  it('calls propose_persona_bible_change and parses the row', async () => {
    const { supabase, rpc } = client({ data: [ROW] });
    await expect(insertProposal(supabase, 'user-1', PROPOSAL)).resolves.toMatchObject({ kind: 'proposed', row: { id: 'prop-1', layer: 'style' } });
    expect(rpc).toHaveBeenCalledWith('propose_persona_bible_change', {
      p_user_id: 'user-1',
      p_persona_id: 'persona-1',
      p_experiment_id: 'exp-1',
      p_changes: { tone: 'warm' },
      p_layer: 'style',
      p_reason: 'r',
    });
  });

  it('maps the database refusals and throws on anything else', async () => {
    const cases = [['PT404', 'persona_not_found'], ['PT422', 'test_not_eligible'], ['PT409', 'test_used']] as const;
    for (const [code, kind] of cases) {
      await expect(insertProposal(client({ error: { code, message: 'x' } }).supabase, 'u', PROPOSAL)).resolves.toEqual({ kind });
    }
    await expect(insertProposal(client({ error: { code: 'XX000', message: 'boom' } }).supabase, 'u', PROPOSAL)).rejects.toThrow('boom');
    await expect(insertProposal(client({ data: [{ ...ROW, layer: 'voice' }] }).supabase, 'u', PROPOSAL)).rejects.toThrow('unexpected shape');
  });
});

describe('decideProposal', () => {
  const decision = { proposalId: 'prop-1', decidedBy: 'owner' as const, bible: null, baseBibleUpdatedAt: null, reason: null, evidencePostIds: null };

  it('passes the decision to decide_persona_bible_proposal', async () => {
    const { supabase, rpc } = client({ data: [{ ...ROW, status: 'rejected', decided_by: 'owner', decided_at: '2026-12-12T00:00:00Z' }] });
    await expect(decideProposal(supabase, 'user-1', decision)).resolves.toMatchObject({ kind: 'decided', row: { status: 'rejected' } });
    expect(rpc).toHaveBeenCalledWith('decide_persona_bible_proposal', {
      p_user_id: 'user-1',
      p_proposal_id: 'prop-1',
      p_decided_by: 'owner',
      p_bible: null,
      p_base_bible_updated_at: null,
      p_reason: null,
      p_evidence_post_ids: null,
    });
  });

  it('maps the database refusals', async () => {
    const cases = [['PT404', 'not_found'], ['PT409', 'already_decided'], ['PT412', 'bible_changed']] as const;
    for (const [code, kind] of cases) {
      await expect(decideProposal(client({ error: { code, message: 'x' } }).supabase, 'u', decision)).resolves.toEqual({ kind });
    }
    await expect(decideProposal(client({ error: { code: 'XX000', message: 'boom' } }).supabase, 'u', decision)).rejects.toThrow('boom');
  });
});

describe('reads', () => {
  it('loads the validated bible', async () => {
    const { supabase } = client({}, () => ({ data: { bible: { version: 1, tone: 'calm' }, bible_updated_at: '2026-12-01T00:00:00Z' } }));
    await expect(loadProposalPersona(supabase, 'u', 'persona-1')).resolves.toEqual({
      bible: { version: 1, tone: 'calm' },
      bibleUpdatedAt: '2026-12-01T00:00:00Z',
    });
  });

  it('answers null for an unknown persona and throws on a broken stored bible', async () => {
    await expect(loadProposalPersona(client({}, () => ({ data: null })).supabase, 'u', 'p')).resolves.toBeNull();
    const broken = client({}, () => ({ data: { bible: { version: 2 }, bible_updated_at: null } }));
    await expect(loadProposalPersona(broken.supabase, 'u', 'p')).rejects.toThrow('stored persona bible is invalid');
  });

  it('lists only pending proposals of the persona, newest first', async () => {
    const { supabase, calls } = client({}, () => ({ data: [ROW] }));
    await expect(listPendingProposals(supabase, 'u', 'persona-1')).resolves.toHaveLength(1);
    expect(opArgs(calls[0] ?? { table: '', ops: [] }, 'eq')).toEqual([['user_id', 'u'], ['persona_id', 'persona-1'], ['status', 'pending']]);
  });

  it('loads one proposal or null', async () => {
    await expect(loadProposal(client({}).supabase, 'u', 'prop-1')).resolves.toMatchObject({ id: 'prop-1' });
    await expect(loadProposal(client({}, () => ({ data: null })).supabase, 'u', 'x')).resolves.toBeNull();
  });
});

describe('testEvidencePostIds', () => {
  it('cites up to ten published posts per arm, oldest first', async () => {
    const posts = [
      ...Array.from({ length: 12 }, (_, i) => ({ id: `pa${String(i).padStart(2, '0')}`, status: 'published', published_at: `2026-12-${String(i + 1).padStart(2, '0')}T00:00:00Z`, experiment_assignments: { arm: 'a' } })),
      { id: 'pb', status: 'published', published_at: '2026-12-01T00:00:00Z', experiment_assignments: { arm: 'b' } },
    ];
    const { supabase } = client({}, () => ({ data: posts }));
    const ids = await testEvidencePostIds(supabase, 'u', 'exp-1');
    expect(ids).toEqual([...Array.from({ length: 10 }, (_, i) => `pa${String(i).padStart(2, '0')}`), 'pb']);
  });

  it('throws when the finished test has no published post to cite', async () => {
    const empty = client({}, () => ({ data: [] }));
    await expect(testEvidencePostIds(empty.supabase, 'u', 'exp-1')).rejects.toThrow('the finished test has no published posts to cite as evidence');
    const unpublished = client({}, () => ({
      data: [{ id: 'pa', status: 'scheduled', published_at: null, experiment_assignments: { arm: 'a' } }],
    }));
    await expect(testEvidencePostIds(unpublished.supabase, 'u', 'exp-1')).rejects.toThrow('the finished test has no published posts to cite as evidence');
  });
});
