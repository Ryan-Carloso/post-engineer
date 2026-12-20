import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/experiments/ab-tests-store', () => ({ loadTest: vi.fn(), loadTests: vi.fn() }));
vi.mock('@/lib/persona-bible-proposals-store', () => ({
  decideProposal: vi.fn(),
  insertProposal: vi.fn(),
  listPendingProposals: vi.fn(),
  loadProposal: vi.fn(),
  loadProposalPersona: vi.fn(),
  testEvidencePostIds: vi.fn(),
}));

import { ExperimentTestSchema, type ExperimentTest } from '@/lib/contracts/experiment-tests';
import { loadTest, loadTests } from '@/lib/experiments/ab-tests-store';
import {
  decideProposal,
  insertProposal,
  listPendingProposals,
  loadProposal,
  loadProposalPersona,
  testEvidencePostIds,
  type ProposalRow,
} from '@/lib/persona-bible-proposals-store';
import { logger } from '@/lib/logger';
import { approveProposal, listProposalViews, proposalReason, proposeBibleChange, rejectProposal } from '../persona-bible-proposals';

const SUPABASE = {} as SupabaseClient;
const USER = 'user-1';
const PERSONA = '11111111-1111-4111-8111-111111111111';
const TEST_ID = '33333333-3333-4333-8333-333333333333';
const ARM = { posts: 10, median: 1, lift: 1, pValue: 0.5, label: 'no_signal', direction: null };
const TEST: ExperimentTest = ExperimentTestSchema.parse({
  id: TEST_ID,
  personaId: PERSONA,
  provider: 'youtube',
  accountId: 'UC-ana',
  variable: 'hook',
  metric: 'retention',
  hypothesis: 'A question hook keeps viewers longer',
  variantA: { name: 'Statement', description: 'Open with a statement' },
  variantB: { name: 'Question', description: 'Open with a question' },
  thumbnailTag: null,
  targetPerVariant: 10,
  status: 'finished',
  stoppedBy: null,
  queuePosition: 2,
  createdAt: '2026-12-01T00:00:00Z',
  startedAt: '2026-12-01T00:00:00Z',
  endedAt: '2026-12-10T00:00:00Z',
  result: { metric: 'retention', window: '7d', pairs: 10, label: 'clear', leader: 'b', pValue: 0.002, difference: 6.5, arms: { a: ARM, b: ARM } },
});
const BIBLE = { version: 1 as const, summary: 'Ana teaches money', tone: 'calm' };
const PERSONA_ROW = { bible: BIBLE, bibleUpdatedAt: '2026-12-05T00:00:00Z' };
const ROW: ProposalRow = {
  id: 'prop-1',
  persona_id: PERSONA,
  experiment_id: TEST_ID,
  changes: { exampleHooks: ['Why do you still pay rent?'] },
  layer: 'style',
  status: 'pending',
  reason: proposalReason(TEST),
  decided_by: null,
  applied_version: null,
  created_at: '2026-12-11T00:00:00Z',
  decided_at: null,
};
const APPLIED: ProposalRow = { ...ROW, status: 'applied', decided_by: 'auto', applied_version: 3, decided_at: '2026-12-11T00:00:01Z' };
const BODY = { personaId: PERSONA, experimentId: TEST_ID, changes: { exampleHooks: ['Why do you still pay rent?'] } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadProposalPersona).mockResolvedValue(PERSONA_ROW);
  vi.mocked(loadTest).mockResolvedValue(TEST);
  vi.mocked(insertProposal).mockResolvedValue({ kind: 'proposed', row: ROW });
  vi.mocked(testEvidencePostIds).mockResolvedValue(['post-1', 'post-2']);
  vi.mocked(decideProposal).mockResolvedValue({ kind: 'decided', row: APPLIED });
});

describe('proposalReason', () => {
  it('names the test and the winning variant', () => {
    expect(proposalReason(TEST)).toBe(`A/B test ${TEST_ID}: "Question" won (clear)`);
  });

  it('clamps a long winner name so the approved reason stays within 200 characters', () => {
    const long: ExperimentTest = { ...TEST, variantB: { name: '"'.repeat(80), description: 'quotes' } };
    const reason = `${proposalReason(long)}, approved by owner`;
    expect(reason).toContain(JSON.stringify(`${'"'.repeat(50)}…`));
    expect(reason.length).toBeLessThanOrEqual(200);
  });

  it('marks a truncated winner name with an ellipsis and leaves an exact fit unmarked', () => {
    const truncated: ExperimentTest = { ...TEST, variantB: { name: 'a'.repeat(51), description: 'long' } };
    expect(proposalReason(truncated)).toBe(`A/B test ${TEST_ID}: "${'a'.repeat(50)}…" won (clear)`);
    const exact: ExperimentTest = { ...TEST, variantB: { name: 'a'.repeat(50), description: 'exact' } };
    expect(proposalReason(exact)).toBe(`A/B test ${TEST_ID}: "${'a'.repeat(50)}" won (clear)`);
  });
});

describe('proposeBibleChange', () => {
  it('applies a list change backed by the test variable at once as auto, citing the test posts', async () => {
    const result = await proposeBibleChange(SUPABASE, USER, BODY);
    expect(result).toMatchObject({ kind: 'proposed', proposal: { status: 'applied', decidedBy: 'auto', appliedVersion: 3, layer: 'style' } });
    expect(insertProposal).toHaveBeenCalledWith(SUPABASE, USER, {
      personaId: PERSONA,
      experimentId: TEST_ID,
      changes: BODY.changes,
      layer: 'style',
      reason: proposalReason(TEST),
    });
    expect(decideProposal).toHaveBeenCalledWith(SUPABASE, USER, {
      proposalId: 'prop-1',
      decidedBy: 'auto',
      bible: { ...BIBLE, exampleHooks: ['Why do you still pay rent?'] },
      baseBibleUpdatedAt: PERSONA_ROW.bibleUpdatedAt,
      reason: proposalReason(TEST),
      evidencePostIds: ['post-1', 'post-2'],
    });
  });

  it('shows the diff, the layer and the test with its counts', async () => {
    const result = await proposeBibleChange(SUPABASE, USER, BODY);
    if (result.kind !== 'proposed') throw new Error(result.kind);
    expect(result.proposal.fields).toEqual([{ field: 'exampleHooks', layer: 'style', before: null, after: ['Why do you still pay rent?'] }]);
    expect(result.proposal.test).toEqual({
      id: TEST_ID,
      hypothesis: TEST.hypothesis,
      label: 'clear',
      winner: 'Question',
      pairs: 10,
      postsA: 10,
      postsB: 10,
      difference: 6.5,
    });
  });

  it('keeps a core change pending', async () => {
    vi.mocked(insertProposal).mockResolvedValue({ kind: 'proposed', row: { ...ROW, changes: { summary: 'Ana asks questions' }, layer: 'core' } });
    const result = await proposeBibleChange(SUPABASE, USER, { ...BODY, changes: { summary: 'Ana asks questions' } });
    expect(result).toMatchObject({ kind: 'proposed', proposal: { status: 'pending', layer: 'core' } });
    expect(vi.mocked(insertProposal).mock.calls[0]?.[2]).toMatchObject({ layer: 'core' });
    expect(decideProposal).not.toHaveBeenCalled();
  });

  it('keeps a text change, a removal and a field the test variable does not back pending', async () => {
    const thumbnail: ExperimentTest = { ...TEST, variable: 'thumbnail', metric: 'views_lift', thumbnailTag: 'face' };
    const cases: Array<{ changes: ProposalRow['changes']; test: ExperimentTest }> = [
      { changes: { tone: 'curious, opens with a question' }, test: TEST },
      { changes: { exampleHooks: null }, test: TEST },
      { changes: { pillars: ['budget', 'debt'] }, test: TEST },
      { changes: { exampleHooks: ['Why do you still pay rent?'] }, test: thumbnail },
    ];
    vi.mocked(loadProposalPersona).mockResolvedValue({ ...PERSONA_ROW, bible: { ...BIBLE, exampleHooks: ['old hook'], pillars: ['budget'] } });
    for (const { changes, test } of cases) {
      vi.mocked(loadTest).mockResolvedValueOnce(test);
      vi.mocked(insertProposal).mockResolvedValueOnce({ kind: 'proposed', row: { ...ROW, changes } });
      expect(await proposeBibleChange(SUPABASE, USER, { ...BODY, changes })).toMatchObject({ kind: 'proposed', proposal: { status: 'pending', layer: 'style' } });
    }
    expect(insertProposal).toHaveBeenCalledTimes(cases.length);
    expect(decideProposal).not.toHaveBeenCalled();
  });


  it('leaves the proposal pending and logs when the bible changed between the read and the save', async () => {
    const warn = vi.spyOn(logger, 'warn');
    vi.mocked(decideProposal).mockResolvedValue({ kind: 'bible_changed' });
    expect(await proposeBibleChange(SUPABASE, USER, BODY)).toMatchObject({ kind: 'proposed', proposal: { status: 'pending' } });
    expect(warn).toHaveBeenCalledWith(
      '[persona-bible-proposals] auto-apply left the proposal pending',
      expect.objectContaining({ outcome: 'bible_changed' }),
    );
  });

  it('refuses a test that is not a finished clear test of this persona', async () => {
    const refusals: Array<ExperimentTest | null> = [
      null,
      { ...TEST, personaId: '22222222-2222-4222-8222-222222222222' },
      { ...TEST, status: 'running', result: null },
      { ...TEST, result: TEST.result === null ? null : { ...TEST.result, label: 'indicative' } },
      { ...TEST, result: TEST.result === null ? null : { ...TEST.result, leader: null } },
    ];
    for (const test of refusals) {
      vi.mocked(loadTest).mockResolvedValueOnce(test);
      expect(await proposeBibleChange(SUPABASE, USER, BODY)).toMatchObject({ kind: 'invalid', field: 'experimentId' });
    }
    expect(insertProposal).not.toHaveBeenCalled();
  });

  it('refuses a change over the bounds and one that would leave the bible empty', async () => {
    const crowded = { ...BODY, changes: { pillars: ['a', 'b', 'c', 'd'] } };
    expect(await proposeBibleChange(SUPABASE, USER, crowded)).toMatchObject({ kind: 'invalid', field: 'changes', message: expect.stringContaining('at most 3') });
    vi.mocked(loadProposalPersona).mockResolvedValue({ ...PERSONA_ROW, bible: { version: 1, tone: 'calm' } });
    expect(await proposeBibleChange(SUPABASE, USER, { ...BODY, changes: { tone: null } })).toMatchObject({ kind: 'invalid', field: 'changes' });
    expect(insertProposal).not.toHaveBeenCalled();
  });

  it('reports an unknown persona and a test that already backs a proposal', async () => {
    vi.mocked(loadProposalPersona).mockResolvedValueOnce(null);
    expect(await proposeBibleChange(SUPABASE, USER, BODY)).toEqual({ kind: 'persona_not_found' });
    vi.mocked(insertProposal).mockResolvedValueOnce({ kind: 'test_used' });
    expect(await proposeBibleChange(SUPABASE, USER, BODY)).toEqual({ kind: 'test_used' });
    vi.mocked(insertProposal).mockResolvedValueOnce({ kind: 'test_not_eligible' });
    expect(await proposeBibleChange(SUPABASE, USER, BODY)).toMatchObject({ kind: 'invalid', field: 'experimentId' });
  });
});

describe('approveProposal and rejectProposal', () => {
  beforeEach(() => {
    vi.mocked(loadProposal).mockResolvedValue({ ...ROW, layer: 'core', changes: { summary: 'Ana asks questions' } });
  });

  it('applies the change as the agent with the test reason marked as approved by the owner', async () => {
    vi.mocked(decideProposal).mockResolvedValue({ kind: 'decided', row: { ...APPLIED, decided_by: 'owner' } });
    expect(await approveProposal(SUPABASE, USER, 'prop-1')).toMatchObject({ kind: 'decided', proposal: { decidedBy: 'owner' } });
    expect(decideProposal).toHaveBeenCalledWith(SUPABASE, USER, expect.objectContaining({
      decidedBy: 'owner',
      bible: { ...BIBLE, summary: 'Ana asks questions' },
      reason: `${proposalReason(TEST)}, approved by owner`,
      evidencePostIds: ['post-1', 'post-2'],
    }));
  });

  it('truncates a stored reason at the cap so the approved suffix still fits', async () => {
    vi.mocked(loadProposal).mockResolvedValue({ ...ROW, layer: 'core', changes: { summary: 'Ana asks questions' }, reason: 'x'.repeat(200) });
    vi.mocked(decideProposal).mockResolvedValue({ kind: 'decided', row: { ...APPLIED, decided_by: 'owner' } });
    expect(await approveProposal(SUPABASE, USER, 'prop-1')).toMatchObject({ kind: 'decided' });
    const reason = vi.mocked(decideProposal).mock.calls[0]?.[2].reason;
    expect(reason).toBe(`${'x'.repeat(181)}, approved by owner`);
    expect(reason?.length).toBeLessThanOrEqual(200);
  });

  it('rejects without touching the bible', async () => {
    vi.mocked(decideProposal).mockResolvedValue({ kind: 'decided', row: { ...ROW, status: 'rejected', decided_by: 'owner', decided_at: '2026-12-12T00:00:00Z' } });
    expect(await rejectProposal(SUPABASE, USER, 'prop-1')).toMatchObject({ kind: 'decided', proposal: { status: 'rejected' } });
    expect(decideProposal).toHaveBeenCalledWith(SUPABASE, USER, {
      proposalId: 'prop-1',
      decidedBy: 'owner',
      bible: null,
      baseBibleUpdatedAt: null,
      reason: null,
      evidencePostIds: null,
    });
  });

  it('reports an unknown proposal, a decided one and a bible that changed meanwhile', async () => {
    vi.mocked(loadProposal).mockResolvedValueOnce(null);
    expect(await approveProposal(SUPABASE, USER, 'x')).toEqual({ kind: 'not_found' });
    vi.mocked(loadProposal).mockResolvedValueOnce(APPLIED);
    expect(await approveProposal(SUPABASE, USER, 'prop-1')).toEqual({ kind: 'already_decided' });
    vi.mocked(decideProposal).mockResolvedValueOnce({ kind: 'bible_changed' });
    expect(await approveProposal(SUPABASE, USER, 'prop-1')).toEqual({ kind: 'bible_changed' });
    vi.mocked(loadTest).mockResolvedValueOnce(null);
    expect(await rejectProposal(SUPABASE, USER, 'prop-1')).toEqual({ kind: 'not_found' });
    vi.mocked(loadProposal).mockResolvedValueOnce(APPLIED);
    expect(await rejectProposal(SUPABASE, USER, 'prop-1')).toEqual({ kind: 'already_decided' });
    expect(decideProposal).not.toHaveBeenCalledWith(SUPABASE, USER, expect.objectContaining({ bible: null }));
  });

  it('refuses to approve a change that no longer fits the bible', async () => {
    vi.mocked(loadProposalPersona).mockResolvedValue({ ...PERSONA_ROW, bible: { version: 1, summary: 'only' } });
    vi.mocked(loadProposal).mockResolvedValue({ ...ROW, changes: { summary: null } });
    expect(await approveProposal(SUPABASE, USER, 'prop-1')).toMatchObject({ kind: 'invalid' });
  });

  it('refuses to approve a merge over the list item cap instead of throwing', async () => {
    const pillars = Array.from({ length: 21 }, (_, index) => `pillar ${index}`);
    vi.mocked(loadProposal).mockResolvedValue({ ...ROW, changes: { pillars } });
    await expect(approveProposal(SUPABASE, USER, 'prop-1')).resolves.toEqual({
      kind: 'invalid',
      message: 'changes: the merged bible would be invalid',
    });
    expect(decideProposal).not.toHaveBeenCalled();
  });
});

describe('listProposalViews', () => {
  it('lists the pending proposals with their tests and skips one whose test is gone', async () => {
    vi.mocked(listPendingProposals).mockResolvedValue([ROW, { ...ROW, id: 'prop-2', experiment_id: 'gone' }]);
    vi.mocked(loadTests).mockResolvedValue([TEST]);
    const views = await listProposalViews(SUPABASE, USER, PERSONA);
    expect(views?.map((view) => view.id)).toEqual(['prop-1']);
    expect(loadTests).toHaveBeenCalledWith(SUPABASE, USER, [TEST_ID, 'gone']);
  });

  it('answers null for an unknown persona', async () => {
    vi.mocked(loadProposalPersona).mockResolvedValue(null);
    expect(await listProposalViews(SUPABASE, USER, PERSONA)).toBeNull();
  });
});
