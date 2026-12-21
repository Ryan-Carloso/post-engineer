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
    constructor(readonly code: string, message: string, readonly currentVersion: number | null = null) { super(message); }
  }
  return { loadPersonaPersonality: vi.fn(), savePersonaPersonality: vi.fn(), PersonalityStoreError };
});

import { ExperimentTestSchema, type ExperimentTest } from '@/lib/contracts/experiment-tests';
import { loadTest, loadTests } from '@/lib/experiments/ab-tests-store';
import { loadPersonaPersonality, savePersonaPersonality } from '@/lib/persona-personality-store';
import {
  insertProposal,
  listPendingProposals,
  loadProposal,
  markProposalApplied,
  markProposalRejected,
  testEvidencePostIds,
  type ProposalRow,
} from '@/lib/persona-personality-proposals-store';
import { approveProposal, listProposalViews, proposalReason, proposePersonalityChange, rejectProposal } from '@/lib/persona-personality-proposals';

const SUPABASE = {} as SupabaseClient;
const USER = 'user-1';
const PERSONA = '11111111-1111-4111-8111-111111111111';
const TEST_ID = '33333333-3333-4333-8333-333333333333';
const CURRENT = '# Personality\n\n## Summary\n\nAna teaches money\n\n## Tone\n\ncalm\n\n## Example hooks\n\n- old hook\n';
const PROPOSED = '# Personality\n\n## Summary\n\nAna teaches money\n\n## Tone\n\ncalm\n\n## Example hooks\n\n- new hook\n';
const ARM = { posts: 10, median: 1, lift: 1, pValue: 0.5, label: 'no_signal', direction: null };
const TEST: ExperimentTest = ExperimentTestSchema.parse({
  id: TEST_ID, personaId: PERSONA, provider: 'youtube', accountId: 'UC-ana', variable: 'hook', metric: 'retention',
  hypothesis: 'A question hook keeps viewers longer', variantA: { name: 'Statement', description: 'Open with a statement' },
  variantB: { name: 'Question', description: 'Open with a question' }, thumbnailTag: null, targetPerVariant: 10,
  status: 'finished', stoppedBy: null, queuePosition: 2, createdAt: '2026-12-01T00:00:00Z', startedAt: '2026-12-01T00:00:00Z',
  endedAt: '2026-12-10T00:00:00Z',
  result: { metric: 'retention', window: '7d', pairs: 10, label: 'clear', leader: 'b', pValue: 0.002, difference: 6.5, arms: { a: ARM, b: ARM } },
});
const ROW: ProposalRow = {
  id: 'prop-1', persona_id: PERSONA, experiment_id: TEST_ID, changes: { exampleHooks: ['new hook'] }, layer: 'style', status: 'pending',
  reason: proposalReason(TEST), decided_by: null, applied_version: null, created_at: '2026-12-11T00:00:00Z', decided_at: null,
  proposed_markdown: PROPOSED, base_version: 1,
};
const APPLIED: ProposalRow = { ...ROW, status: 'applied', decided_by: 'auto', applied_version: 2, decided_at: '2026-12-11T00:00:01Z' };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadPersonaPersonality).mockResolvedValue({ name: 'Ana', markdown: CURRENT, version: 1, updatedAt: '2026-12-01T00:00:00Z' });
  vi.mocked(loadTest).mockResolvedValue(TEST);
  vi.mocked(loadTests).mockResolvedValue([TEST]);
  vi.mocked(insertProposal).mockResolvedValue({ kind: 'proposed', row: ROW });
  vi.mocked(testEvidencePostIds).mockResolvedValue(['post-1']);
  vi.mocked(savePersonaPersonality).mockResolvedValue({ markdown: PROPOSED, version: 2, updatedAt: '2026-12-11T00:00:01Z' });
  vi.mocked(markProposalApplied).mockResolvedValue({ kind: 'decided', row: APPLIED });
  vi.mocked(markProposalRejected).mockResolvedValue({ kind: 'decided', row: { ...ROW, status: 'rejected', decided_by: 'owner', decided_at: '2026-12-11T00:00:01Z' } });
  vi.mocked(listPendingProposals).mockResolvedValue([ROW]);
  vi.mocked(loadProposal).mockResolvedValue(ROW);
});

describe('proposePersonalityChange', () => {
  it('diffs the markdown, inserts a pending proposal and auto-applies a backed style list change', async () => {
    const result = await proposePersonalityChange(SUPABASE, USER, { personaId: PERSONA, experimentId: TEST_ID, markdown: PROPOSED });
    expect(result).toMatchObject({ kind: 'proposed', proposal: { status: 'applied', layer: 'style' } });
    expect(insertProposal).toHaveBeenCalledWith(SUPABASE, USER, expect.objectContaining({
      changes: { exampleHooks: ['new hook'] }, layer: 'style', proposedMarkdown: PROPOSED, baseVersion: 1,
    }));
    expect(savePersonaPersonality).toHaveBeenCalledWith(expect.objectContaining({
      markdown: PROPOSED, author: 'agent', writeId: ROW.id, expectedVersion: 1,
    }));
    expect(markProposalApplied).toHaveBeenCalledWith(SUPABASE, USER, ROW.id, 'auto', 2);
  });

  it('leaves a core or unbacked change pending', async () => {
    vi.mocked(loadPersonaPersonality).mockResolvedValue({ name: 'Ana', markdown: CURRENT, version: 1, updatedAt: null });
    const toneChange = CURRENT.replace('calm', 'warm');
    const result = await proposePersonalityChange(SUPABASE, USER, { personaId: PERSONA, experimentId: TEST_ID, markdown: toneChange });
    expect(result).toMatchObject({ kind: 'proposed', proposal: { status: 'pending' } });
    expect(savePersonaPersonality).not.toHaveBeenCalled();
  });

  it('refuses invalid markdown, clearing, no-change and over-bounds proposals before insert', async () => {
    for (const markdown of ['hello\n', '# Personality\n', CURRENT]) {
      const result = await proposePersonalityChange(SUPABASE, USER, { personaId: PERSONA, experimentId: TEST_ID, markdown });
      expect(result).toMatchObject({ kind: 'invalid', field: 'markdown' });
    }
    const many = '# Personality\n\n## Summary\n\nnew\n\n## Tone\n\nnew\n\n## Notes\n\nnew\n';
    expect(await proposePersonalityChange(SUPABASE, USER, { personaId: PERSONA, experimentId: TEST_ID, markdown: many })).toMatchObject({ kind: 'invalid' });
    expect(insertProposal).not.toHaveBeenCalled();
  });

  it('returns persona_not_found and refuses an ineligible test', async () => {
    vi.mocked(loadPersonaPersonality).mockResolvedValueOnce(null);
    expect(await proposePersonalityChange(SUPABASE, USER, { personaId: PERSONA, experimentId: TEST_ID, markdown: PROPOSED })).toEqual({ kind: 'persona_not_found' });
    vi.mocked(loadTest).mockResolvedValueOnce({ ...TEST, result: { ...TEST.result!, label: 'insufficient' } });
    expect(await proposePersonalityChange(SUPABASE, USER, { personaId: PERSONA, experimentId: TEST_ID, markdown: PROPOSED })).toMatchObject({ kind: 'invalid', field: 'experimentId' });
  });
});

describe('approveProposal and rejectProposal', () => {
  it('approves a proposal by saving its markdown and marking it applied', async () => {
    const result = await approveProposal(SUPABASE, USER, ROW.id);
    expect(result).toMatchObject({ kind: 'decided', proposal: { status: 'applied', decidedBy: 'auto' } });
    expect(savePersonaPersonality).toHaveBeenCalledWith(expect.objectContaining({
      markdown: PROPOSED, author: 'agent', restoredFrom: null, writeId: ROW.id, expectedVersion: 1,
    }));
    expect(markProposalApplied).toHaveBeenCalledWith(SUPABASE, USER, ROW.id, 'owner', 2);
  });

  it('returns personality_changed when the saved version conflicts', async () => {
    const { PersonalityStoreError } = await import('@/lib/persona-personality-store');
    vi.mocked(savePersonaPersonality).mockRejectedValue(new PersonalityStoreError('conflict', 'conflict', 2));
    await expect(approveProposal(SUPABASE, USER, ROW.id)).resolves.toEqual({ kind: 'personality_changed' });
  });

  it('rejects a pending proposal', async () => {
    const result = await rejectProposal(SUPABASE, USER, ROW.id);
    expect(result).toMatchObject({ kind: 'decided', proposal: { status: 'rejected' } });
    expect(markProposalRejected).toHaveBeenCalledWith(SUPABASE, USER, ROW.id);
  });

  it('lists pending proposals with the current field values as before', async () => {
    const result = await listProposalViews(SUPABASE, USER, PERSONA);
    expect(result?.[0]?.fields).toEqual([{ field: 'exampleHooks', layer: 'style', before: ['old hook'], after: ['new hook'] }]);
  });
});
