import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/experiments/ab-tests-store', () => ({ loadTest: vi.fn(), loadTests: vi.fn() }));
vi.mock('@/lib/persona-personality-proposals-store', () => ({
  insertProposal: vi.fn(),
  listPendingProposals: vi.fn(),
  loadProposal: vi.fn(),
  markProposalApplied: vi.fn(),
  markProposalRejected: vi.fn(),
  testEvidencePostIds: vi.fn(),
}));
vi.mock('@/lib/persona-personality-store', () => {
  class PersonalityStoreError extends Error {
    constructor(readonly code: string, message: string, readonly currentVersion: number | null = null) {
      super(message);
      this.name = 'PersonalityStoreError';
    }
  }
  return { loadPersonaPersonality: vi.fn(), savePersonaPersonality: vi.fn(), PersonalityStoreError };
});
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { ExperimentTestSchema, type ExperimentTest } from '@/lib/contracts/experiment-tests';
import { loadTest, loadTests } from '@/lib/experiments/ab-tests-store';
import { logger } from '@/lib/logger';
import {
  PersonalityStoreError,
  loadPersonaPersonality,
  savePersonaPersonality,
} from '@/lib/persona-personality-store';
import {
  insertProposal,
  listPendingProposals,
  loadProposal,
  markProposalApplied,
  markProposalRejected,
  testEvidencePostIds,
  type ProposalRow,
} from '@/lib/persona-personality-proposals-store';
import {
  approveProposal,
  listProposalViews,
  proposalReason,
  proposePersonalityChange,
  rejectProposal,
} from '@/lib/persona-personality-proposals';

const SUPABASE = {} as SupabaseClient;
const USER = 'user-1';
const PERSONA = '11111111-1111-4111-8111-111111111111';
const TEST_ID = '33333333-3333-4333-8333-333333333333';
const CURRENT = '# Personality\n\n## Summary\n\nAna teaches money\n\n## Tone\n\ncalm\n\n## Example hooks\n\n- old hook\n';
const PROPOSED = CURRENT.replace('- old hook', '- new hook');
const NOT_ELIGIBLE = 'experimentId must be a finished test of this persona with a clear result.';
const ARM = { posts: 10, median: 1, lift: 1, pValue: 0.5, label: 'no_signal', direction: null };

function makeTest(overrides: Record<string, unknown> = {}): ExperimentTest {
  return ExperimentTestSchema.parse({
    id: TEST_ID, personaId: PERSONA, provider: 'youtube', accountId: 'UC-ana', variable: 'hook', metric: 'retention',
    hypothesis: 'A question hook keeps viewers longer', variantA: { name: 'Statement', description: 'Open with a statement' },
    variantB: { name: 'Question', description: 'Open with a question' }, thumbnailTag: null, targetPerVariant: 10,
    status: 'finished', stoppedBy: null, queuePosition: 2, createdAt: '2026-12-01T00:00:00Z', startedAt: '2026-12-01T00:00:00Z',
    endedAt: '2026-12-10T00:00:00Z',
    result: { metric: 'retention', window: '7d', pairs: 10, label: 'clear', leader: 'b', pValue: 0.002, difference: 6.5, arms: { a: ARM, b: ARM } },
    ...overrides,
  });
}

const TEST = makeTest();
const ROW: ProposalRow = {
  id: 'prop-1', persona_id: PERSONA, experiment_id: TEST_ID, changes: { exampleHooks: ['new hook'] }, layer: 'style',
  status: 'pending', reason: proposalReason(TEST), decided_by: null, applied_version: null,
  created_at: '2026-12-11T00:00:00Z', decided_at: null, proposed_markdown: PROPOSED, base_version: 1,
};

function propose(markdown = PROPOSED) {
  return proposePersonalityChange(SUPABASE, USER, { personaId: PERSONA, experimentId: TEST_ID, markdown });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadPersonaPersonality).mockResolvedValue({ name: 'Ana', markdown: CURRENT, version: 1, updatedAt: null });
  vi.mocked(loadTest).mockResolvedValue(TEST);
  vi.mocked(loadTests).mockResolvedValue([TEST]);
  vi.mocked(insertProposal).mockResolvedValue({ kind: 'proposed', row: ROW });
  vi.mocked(testEvidencePostIds).mockResolvedValue(['post-1']);
  vi.mocked(savePersonaPersonality).mockResolvedValue({ markdown: PROPOSED, version: 2, updatedAt: '2026-12-11T00:00:01Z' });
  vi.mocked(markProposalApplied).mockResolvedValue({
    kind: 'decided',
    row: { ...ROW, status: 'applied', decided_by: 'auto', applied_version: 2, decided_at: '2026-12-11T00:00:01Z' },
  });
  vi.mocked(markProposalRejected).mockResolvedValue({
    kind: 'decided',
    row: { ...ROW, status: 'rejected', decided_by: 'owner', decided_at: '2026-12-11T00:00:01Z' },
  });
  vi.mocked(listPendingProposals).mockResolvedValue([ROW]);
  vi.mocked(loadProposal).mockResolvedValue(ROW);
});

describe('proposalReason', () => {
  it('names the winning variant for either leader', () => {
    expect(proposalReason(TEST)).toBe(`A/B test ${TEST_ID}: "Question" won (clear)`);
    const leaderA = makeTest({ result: { ...TEST.result!, leader: 'a' } });
    expect(proposalReason(leaderA)).toBe(`A/B test ${TEST_ID}: "Statement" won (clear)`);
  });

  it('falls back to no variant without a result or a leader', () => {
    expect(proposalReason(makeTest({ result: null }))).toBe(`A/B test ${TEST_ID}: no variant won (clear)`);
    expect(proposalReason(makeTest({ result: { ...TEST.result!, leader: null } }))).toBe(
      `A/B test ${TEST_ID}: no variant won (clear)`,
    );
  });

  it('keeps a 50-character winner whole and truncates a longer one with an ellipsis', () => {
    const exact = 'x'.repeat(50);
    const longer = 'y'.repeat(51);
    const withWinner = (name: string) => makeTest({ variantB: { name, description: 'd' } });
    expect(proposalReason(withWinner(exact))).toBe(`A/B test ${TEST_ID}: "${exact}" won (clear)`);
    expect(proposalReason(withWinner(longer))).toBe(`A/B test ${TEST_ID}: "${'y'.repeat(50)}…" won (clear)`);
  });

  it('truncates by code point so astral characters stay whole', () => {
    const winner = '🎬'.repeat(51);
    const test = makeTest({ variantB: { name: winner, description: 'd' } });
    expect(proposalReason(test)).toBe(`A/B test ${TEST_ID}: "${'🎬'.repeat(50)}…" won (clear)`);
  });
});

describe('proposePersonalityChange eligibility and bounds', () => {
  it.each([
    ['a missing test', null],
    ['another persona test', makeTest({ personaId: '22222222-2222-4222-8222-222222222222' })],
    ['a running test', makeTest({ status: 'running', endedAt: null, result: null })],
    ['a finished test without a result', makeTest({ result: null })],
    ['a test without a leader', makeTest({ result: { ...TEST.result!, leader: null } })],
  ])('refuses %s with the exact eligibility message', async (_name, test) => {
    vi.mocked(loadTest).mockResolvedValue(test);
    await expect(propose()).resolves.toEqual({ kind: 'invalid', field: 'experimentId', message: NOT_ELIGIBLE });
    expect(insertProposal).not.toHaveBeenCalled();
  });

  it('refuses a proposal past the per-field item bound with the exact message', async () => {
    const markdown = CURRENT.replace('- old hook', '- old hook\n- h2\n- h3\n- h4\n- h5');
    await expect(propose(markdown)).resolves.toEqual({
      kind: 'invalid',
      field: 'markdown',
      message: 'changes.exampleHooks: add or remove at most 3 items per proposal',
    });
    expect(insertProposal).not.toHaveBeenCalled();
  });

  it('refuses clearing the whole personality', async () => {
    await expect(propose('# Personality\n')).resolves.toEqual({
      kind: 'invalid',
      field: 'markdown',
      message: 'markdown: a proposal cannot clear the whole personality',
    });
  });

  it('throws a storage error when the stored personality no longer parses', async () => {
    vi.mocked(loadPersonaPersonality).mockResolvedValue({ name: 'Ana', markdown: '# Broken\n\nlegacy\n', version: 1, updatedAt: null });
    const failure = await propose().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PersonalityStoreError);
    expect((failure as PersonalityStoreError).code).toBe('storage');
    expect((failure as Error).message).toContain('the stored personality is invalid:');
    expect(insertProposal).not.toHaveBeenCalled();
  });

  it('maps insert outcomes: test_used stays, the rest become the eligibility error', async () => {
    vi.mocked(insertProposal).mockResolvedValueOnce({ kind: 'test_used' });
    await expect(propose()).resolves.toEqual({ kind: 'test_used' });
    vi.mocked(insertProposal).mockResolvedValueOnce({ kind: 'test_not_eligible' });
    await expect(propose()).resolves.toEqual({ kind: 'invalid', field: 'experimentId', message: NOT_ELIGIBLE });
    vi.mocked(insertProposal).mockResolvedValueOnce({ kind: 'persona_not_found' });
    await expect(propose()).resolves.toEqual({ kind: 'invalid', field: 'experimentId', message: NOT_ELIGIBLE });
    expect(savePersonaPersonality).not.toHaveBeenCalled();
  });

  it('keeps the proposal pending and warns when auto-apply conflicts', async () => {
    vi.mocked(savePersonaPersonality).mockRejectedValue(new PersonalityStoreError('conflict', 'stale', 9));
    const result = await propose();
    expect(result).toMatchObject({ kind: 'proposed', proposal: { status: 'pending', appliedVersion: null } });
    expect(logger.warn).toHaveBeenCalledWith(
      '[persona-personality-proposals] auto-apply left the proposal pending',
      { proposalId: ROW.id, outcome: 'personality_changed' },
    );
    expect(markProposalApplied).not.toHaveBeenCalled();
  });

  it.each(['already_decided', 'not_found'] as const)(
    'reports the auto-applied proposal as applied when marking returns %s after the save',
    async (kind) => {
      vi.mocked(markProposalApplied).mockResolvedValue({ kind });
      const result = await propose();
      expect(result).toMatchObject({
        kind: 'proposed',
        proposal: { status: 'applied', decidedBy: 'auto', appliedVersion: 2, decidedAt: '2026-12-11T00:00:01Z' },
      });
      expect(logger.error).toHaveBeenCalledWith(
        '[persona-personality-proposals] personality applied but marking the proposal applied failed',
        undefined,
        { proposalId: ROW.id, outcome: kind },
      );
      expect(logger.warn).not.toHaveBeenCalled();
    },
  );

  it('reports the auto-applied proposal as applied when marking throws after the save', async () => {
    const failure = new Error('personality proposal apply failed: db down');
    vi.mocked(markProposalApplied).mockRejectedValue(failure);
    const result = await propose();
    expect(result).toMatchObject({
      kind: 'proposed',
      proposal: { status: 'applied', decidedBy: 'auto', appliedVersion: 2, decidedAt: '2026-12-11T00:00:01Z' },
    });
    expect(logger.error).toHaveBeenCalledWith(
      '[persona-personality-proposals] personality applied but marking the proposal applied failed',
      failure,
      { proposalId: ROW.id, outcome: 'threw' },
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('rethrows a non-conflict save failure during auto-apply', async () => {
    vi.mocked(savePersonaPersonality).mockRejectedValue(new Error('r2 down'));
    await expect(propose()).rejects.toThrow('r2 down');
  });

  it('returns the full pending view for a core change without auto-applying', async () => {
    const coreRow: ProposalRow = { ...ROW, changes: { summary: 'Ana asks questions' }, layer: 'core' };
    vi.mocked(insertProposal).mockResolvedValue({ kind: 'proposed', row: coreRow });
    const result = await propose(CURRENT.replace('Ana teaches money', 'Ana asks questions'));
    expect(result).toEqual({
      kind: 'proposed',
      proposal: {
        id: ROW.id,
        personaId: PERSONA,
        experimentId: TEST_ID,
        layer: 'core',
        status: 'pending',
        reason: ROW.reason,
        decidedBy: null,
        appliedVersion: null,
        createdAt: ROW.created_at,
        decidedAt: null,
        fields: [{ field: 'summary', layer: 'core', before: 'Ana teaches money', after: 'Ana asks questions' }],
        test: {
          id: TEST_ID,
          hypothesis: 'A question hook keeps viewers longer',
          label: 'clear',
          winner: 'Question',
          pairs: 10,
          postsA: 10,
          postsB: 10,
          difference: 6.5,
        },
      },
    });
    expect(savePersonaPersonality).not.toHaveBeenCalled();
  });
});

describe('approveProposal and rejectProposal branches', () => {
  it('answers not_found when the proposal, its test or its persona is gone', async () => {
    vi.mocked(loadProposal).mockResolvedValueOnce(null);
    await expect(approveProposal(SUPABASE, USER, ROW.id)).resolves.toEqual({ kind: 'not_found' });
    vi.mocked(loadTest).mockResolvedValueOnce(null);
    await expect(approveProposal(SUPABASE, USER, ROW.id)).resolves.toEqual({ kind: 'not_found' });
    vi.mocked(loadPersonaPersonality).mockResolvedValueOnce(null);
    await expect(rejectProposal(SUPABASE, USER, ROW.id)).resolves.toEqual({ kind: 'not_found' });
    expect(savePersonaPersonality).not.toHaveBeenCalled();
    expect(markProposalRejected).not.toHaveBeenCalled();
  });

  it.each(['applied', 'rejected'] as const)('answers already_decided for a %s proposal', async (status) => {
    vi.mocked(loadProposal).mockResolvedValue({ ...ROW, status, decided_by: 'owner' });
    await expect(approveProposal(SUPABASE, USER, ROW.id)).resolves.toEqual({ kind: 'already_decided' });
    await expect(rejectProposal(SUPABASE, USER, ROW.id)).resolves.toEqual({ kind: 'already_decided' });
    expect(savePersonaPersonality).not.toHaveBeenCalled();
    expect(markProposalRejected).not.toHaveBeenCalled();
  });

  it.each(['not_found', 'already_decided'] as const)(
    'reports approve as decided when marking returns %s after the save',
    async (kind) => {
      vi.mocked(markProposalApplied).mockResolvedValue({ kind });
      const result = await approveProposal(SUPABASE, USER, ROW.id);
      expect(result).toMatchObject({
        kind: 'decided',
        proposal: { status: 'applied', decidedBy: 'owner', appliedVersion: 2, decidedAt: '2026-12-11T00:00:01Z' },
      });
      expect(logger.error).toHaveBeenCalledWith(
        '[persona-personality-proposals] personality applied but marking the proposal applied failed',
        undefined,
        { proposalId: ROW.id, outcome: kind },
      );
    },
  );

  it('reports approve as decided when marking throws after the save', async () => {
    const failure = new Error('personality proposal apply failed: db down');
    vi.mocked(markProposalApplied).mockRejectedValue(failure);
    const result = await approveProposal(SUPABASE, USER, ROW.id);
    expect(result).toMatchObject({
      kind: 'decided',
      proposal: { status: 'applied', decidedBy: 'owner', appliedVersion: 2, decidedAt: '2026-12-11T00:00:01Z' },
    });
    expect(logger.error).toHaveBeenCalledWith(
      '[persona-personality-proposals] personality applied but marking the proposal applied failed',
      failure,
      { proposalId: ROW.id, outcome: 'threw' },
    );
  });

  it('keeps personality_changed when the save itself conflicts and never marks', async () => {
    vi.mocked(savePersonaPersonality).mockRejectedValue(new PersonalityStoreError('conflict', 'stale', 9));
    await expect(approveProposal(SUPABASE, USER, ROW.id)).resolves.toEqual({ kind: 'personality_changed' });
    expect(markProposalApplied).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it.each(['not_found', 'already_decided'] as const)(
    'maps a %s mark-rejected outcome through reject',
    async (kind) => {
      vi.mocked(markProposalRejected).mockResolvedValue({ kind });
      await expect(rejectProposal(SUPABASE, USER, ROW.id)).resolves.toEqual({ kind });
    },
  );

  it('saves with null evidence and the owner-approved reason suffix', async () => {
    vi.mocked(testEvidencePostIds).mockResolvedValue([]);
    await approveProposal(SUPABASE, USER, ROW.id);
    expect(savePersonaPersonality).toHaveBeenCalledWith(expect.objectContaining({
      evidencePostIds: null,
      reason: `${ROW.reason}, approved by owner`,
    }));
  });

  it('truncates the approved reason to the reason limit without splitting a surrogate pair', async () => {
    const room = 200 - ', approved by owner'.length;
    const reason = `${'a'.repeat(room - 1)}🎬${'b'.repeat(40)}`;
    vi.mocked(loadProposal).mockResolvedValue({ ...ROW, reason });
    await approveProposal(SUPABASE, USER, ROW.id);
    const saved = vi.mocked(savePersonaPersonality).mock.calls[0]?.[0] as { reason: string };
    expect(saved.reason).toBe(`${'a'.repeat(room - 1)}, approved by owner`);
    expect(saved.reason.length).toBeLessThanOrEqual(200);
  });
});

describe('listProposalViews branches', () => {
  it('returns null when the persona is gone', async () => {
    vi.mocked(loadPersonaPersonality).mockResolvedValue(null);
    await expect(listProposalViews(SUPABASE, USER, PERSONA)).resolves.toBeNull();
    expect(listPendingProposals).not.toHaveBeenCalled();
  });

  it('drops proposals whose test no longer exists', async () => {
    vi.mocked(listPendingProposals).mockResolvedValue([ROW, { ...ROW, id: 'prop-2', experiment_id: 'gone-test' }]);
    const views = await listProposalViews(SUPABASE, USER, PERSONA);
    expect(views?.map((view) => view.id)).toEqual([ROW.id]);
    expect(loadTests).toHaveBeenCalledWith(SUPABASE, USER, [TEST_ID, 'gone-test']);
  });

  it('defaults the test summary when the test has no result', async () => {
    vi.mocked(loadTests).mockResolvedValue([makeTest({ result: null })]);
    const views = await listProposalViews(SUPABASE, USER, PERSONA);
    expect(views?.[0]?.test).toEqual({
      id: TEST_ID,
      hypothesis: 'A question hook keeps viewers longer',
      label: 'insufficient',
      winner: null,
      pairs: 0,
      postsA: 0,
      postsB: 0,
      difference: null,
    });
  });

  it('shows null before values for a persona without a personality and null after for a cleared field', async () => {
    vi.mocked(loadPersonaPersonality).mockResolvedValue({ name: 'Ana', markdown: '# Personality\n', version: null, updatedAt: null });
    vi.mocked(listPendingProposals).mockResolvedValue([{ ...ROW, changes: { tone: null } }]);
    const views = await listProposalViews(SUPABASE, USER, PERSONA);
    expect(views?.[0]?.fields).toEqual([{ field: 'tone', layer: 'style', before: null, after: null }]);
  });
});
