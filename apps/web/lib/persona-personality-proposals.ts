import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  PERSONA_PERSONALITY_FIELD_LAYERS,
  PERSONA_PERSONALITY_REASON_MAX_LENGTH,
  PersonaPersonalityChangesSchema,
  isPersonaPersonalityEmpty,
  personalityChangesLayer,
  proposalAutoApplies,
  proposalBoundsError,
  type PersonaPersonality,
  type PersonaPersonalityChanges,
  type PersonaPersonalityProposal,
} from '@/lib/contracts/persona-personality';
import { diffPersonaPersonalityFields, parsePersonaPersonalityMarkdown } from '@/lib/contracts/persona-personality-markdown';
import type { ExperimentTest } from '@/lib/contracts/experiment-tests';
import { loadTest, loadTests } from '@/lib/experiments/ab-tests-store';
import { logger } from '@/lib/logger';
import { PersonalityStoreError, loadPersonaPersonality, savePersonaPersonality } from '@/lib/persona-personality-store';
import {
  insertProposal,
  listPendingProposals,
  loadProposal,
  markProposalApplied,
  markProposalRejected,
  testEvidencePostIds,
  type ProposalRow,
} from '@/lib/persona-personality-proposals-store';

export type ProposeResult =
  | { kind: 'proposed'; proposal: PersonaPersonalityProposal }
  | { kind: 'persona_not_found' }
  | { kind: 'invalid'; field: string; message: string }
  | { kind: 'test_used' };

export type DecideResult =
  | { kind: 'decided'; proposal: PersonaPersonalityProposal }
  | { kind: 'not_found' }
  | { kind: 'already_decided' }
  | { kind: 'personality_changed' }
  | { kind: 'invalid'; message: string };

const NOT_ELIGIBLE = 'experimentId must be a finished test of this persona with a clear result.';
const APPROVED_SUFFIX = ', approved by owner';
const REASON_WINNER_MAX_CHARS = 50;

function winnerName(test: ExperimentTest): string | null {
  if (test.result === null || test.result.leader === null) return null;
  return test.result.leader === 'a' ? test.variantA.name : test.variantB.name;
}

export function proposalReason(test: ExperimentTest): string {
  const winner = winnerName(test);
  const chars = winner === null ? [] : Array.from(winner);
  const truncated = chars.length > REASON_WINNER_MAX_CHARS ? '…' : '';
  const named = winner === null ? 'no variant' : JSON.stringify(chars.slice(0, REASON_WINNER_MAX_CHARS).join('') + truncated);
  return `A/B test ${test.id}: ${named} won (clear)`;
}

function approvedReason(reason: string): string {
  const room = PERSONA_PERSONALITY_REASON_MAX_LENGTH - APPROVED_SUFFIX.length;
  const cut = reason.slice(0, room);
  const last = cut.charCodeAt(cut.length - 1);
  return `${last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut}${APPROVED_SUFFIX}`;
}

function eligible(test: ExperimentTest | null, personaId: string): test is ExperimentTest {
  return test !== null && test.personaId === personaId && test.status === 'finished' && test.result !== null && test.result.label === 'clear' && test.result.leader !== null;
}

function proposalView(row: ProposalRow, test: ExperimentTest, before: PersonaPersonality | null): PersonaPersonalityProposal {
  const result = test.result;
  const winner = winnerName(test);
  return {
    id: row.id,
    personaId: row.persona_id,
    experimentId: row.experiment_id,
    layer: row.layer,
    status: row.status,
    reason: row.reason,
    decidedBy: row.decided_by,
    appliedVersion: row.applied_version,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    fields: Object.entries(row.changes).flatMap(([field, value]) => {
      const key = field as keyof PersonaPersonalityChanges;
      const layer = PERSONA_PERSONALITY_FIELD_LAYERS[key as keyof typeof PERSONA_PERSONALITY_FIELD_LAYERS];
      if (layer === undefined) return [];
      return [{
        field: key as PersonaPersonalityProposal['fields'][number]['field'],
        layer,
        before: before === null || before[key] === undefined ? null : before[key],
        after: value === undefined ? null : value,
      }];
    }),
    test: {
      id: test.id,
      hypothesis: test.hypothesis,
      label: result === null ? 'insufficient' : result.label,
      winner,
      pairs: result === null ? 0 : result.pairs,
      postsA: result === null ? 0 : result.arms.a.posts,
      postsB: result === null ? 0 : result.arms.b.posts,
      difference: result === null ? null : result.difference,
    },
  };
}

function parseFields(markdown: string): PersonaPersonality | null {
  const parsed = parsePersonaPersonalityMarkdown(markdown);
  if (!parsed.ok) throw new PersonalityStoreError('storage', `the stored personality is invalid: ${parsed.error}`);
  return parsed.value;
}

function changesFromDiff(before: PersonaPersonality | null, after: PersonaPersonality | null): PersonaPersonalityChanges | null {
  if (after === null) return null;
  const diff = diffPersonaPersonalityFields(before, after);
  if (diff.length === 0) return null;
  const raw = Object.fromEntries(diff.map((item) => [item.field, item.after]));
  const parsed = PersonaPersonalityChangesSchema.safeParse(raw);
  if (!parsed.success) return null;
  return parsed.data;
}

type ApplyInput = { row: ProposalRow; test: ExperimentTest; before: PersonaPersonality | null; decidedBy: 'owner' | 'auto' };

function appliedResult(input: ApplyInput, saved: { version: number; updatedAt: string }): DecideResult {
  const row: ProposalRow = {
    ...input.row,
    status: 'applied',
    decided_by: input.decidedBy,
    applied_version: saved.version,
    decided_at: saved.updatedAt,
  };
  return { kind: 'decided', proposal: proposalView(row, input.test, input.before) };
}

function markFailedResult(input: ApplyInput, saved: { version: number; updatedAt: string }, outcome: string, cause: unknown): DecideResult {
  logger.error('[persona-personality-proposals] personality applied but marking the proposal applied failed', cause, {
    proposalId: input.row.id,
    outcome,
  });
  return appliedResult(input, saved);
}

async function applyRow(supabase: SupabaseClient, userId: string, input: ApplyInput): Promise<DecideResult> {
  const reason = input.decidedBy === 'owner' ? approvedReason(input.row.reason) : input.row.reason;
  const evidence = await testEvidencePostIds(supabase, userId, input.test.id);
  let saved: { version: number; updatedAt: string };
  try {
    saved = await savePersonaPersonality({
      supabase,
      userId,
      personaId: input.row.persona_id,
      markdown: input.row.proposed_markdown,
      author: 'agent',
      reason,
      evidencePostIds: evidence.length === 0 ? null : evidence,
      restoredFrom: null,
      writeId: input.row.id,
      expectedVersion: input.row.base_version,
    });
  } catch (error) {
    if (error instanceof PersonalityStoreError && error.code === 'conflict') return { kind: 'personality_changed' };
    throw error;
  }
  try {
    const outcome = await markProposalApplied(supabase, userId, input.row.id, input.decidedBy, saved.version);
    if (outcome.kind === 'decided') return { kind: 'decided', proposal: proposalView(outcome.row, input.test, input.before) };
    return markFailedResult(input, saved, outcome.kind, undefined);
  } catch (error) {
    return markFailedResult(input, saved, 'threw', error);
  }
}

export async function proposePersonalityChange(
  supabase: SupabaseClient,
  userId: string,
  body: { personaId: string; experimentId: string; markdown: string },
): Promise<ProposeResult> {
  const current = await loadPersonaPersonality(supabase, userId, body.personaId);
  if (current === null) return { kind: 'persona_not_found' };
  const test = await loadTest(supabase, userId, body.experimentId);
  if (!eligible(test, body.personaId)) return { kind: 'invalid', field: 'experimentId', message: NOT_ELIGIBLE };
  const parsed = parsePersonaPersonalityMarkdown(body.markdown);
  if (!parsed.ok) return { kind: 'invalid', field: 'markdown', message: parsed.error };
  if (parsed.value === null) return { kind: 'invalid', field: 'markdown', message: 'markdown: a proposal cannot clear the whole personality' };
  if (isPersonaPersonalityEmpty(parsed.value)) return { kind: 'invalid', field: 'markdown', message: 'markdown: a proposal cannot clear the whole personality' };
  const before = parseFields(current.markdown);
  const changes = changesFromDiff(before, parsed.value);
  if (changes === null) return { kind: 'invalid', field: 'markdown', message: 'markdown: the proposal changes no section or exceeds the proposal bounds' };
  const bounds = proposalBoundsError(before, changes);
  if (bounds !== null) return { kind: 'invalid', field: 'markdown', message: bounds };
  const layer = personalityChangesLayer(changes);
  const inserted = await insertProposal(supabase, userId, {
    personaId: body.personaId,
    experimentId: test.id,
    changes,
    layer,
    reason: proposalReason(test),
    proposedMarkdown: body.markdown,
    baseVersion: current.version,
  });
  if (inserted.kind !== 'proposed') return inserted.kind === 'test_used' ? inserted : { kind: 'invalid', field: 'experimentId', message: NOT_ELIGIBLE };
  const pending: ProposeResult = { kind: 'proposed', proposal: proposalView(inserted.row, test, before) };
  if (layer !== 'style' || !proposalAutoApplies(test.variable, changes)) return pending;
  const applied = await applyRow(supabase, userId, { row: inserted.row, test, before, decidedBy: 'auto' });
  if (applied.kind === 'decided') return { kind: 'proposed', proposal: applied.proposal };
  logger.warn('[persona-personality-proposals] auto-apply left the proposal pending', { proposalId: inserted.row.id, outcome: applied.kind });
  return pending;
}

async function pendingContext(supabase: SupabaseClient, userId: string, proposalId: string) {
  const row = await loadProposal(supabase, userId, proposalId);
  if (row === null) return null;
  const [test, personality] = await Promise.all([loadTest(supabase, userId, row.experiment_id), loadPersonaPersonality(supabase, userId, row.persona_id)]);
  if (test === null || personality === null) return null;
  return { row, test, before: parseFields(personality.markdown) };
}

export async function approveProposal(supabase: SupabaseClient, userId: string, proposalId: string): Promise<DecideResult> {
  const context = await pendingContext(supabase, userId, proposalId);
  if (context === null) return { kind: 'not_found' };
  if (context.row.status !== 'pending') return { kind: 'already_decided' };
  return applyRow(supabase, userId, { row: context.row, test: context.test, before: context.before, decidedBy: 'owner' });
}

export async function rejectProposal(supabase: SupabaseClient, userId: string, proposalId: string): Promise<DecideResult> {
  const context = await pendingContext(supabase, userId, proposalId);
  if (context === null) return { kind: 'not_found' };
  if (context.row.status !== 'pending') return { kind: 'already_decided' };
  const outcome = await markProposalRejected(supabase, userId, proposalId);
  if (outcome.kind !== 'decided') return outcome.kind === 'not_found' ? { kind: 'not_found' } : { kind: 'already_decided' };
  return { kind: 'decided', proposal: proposalView(outcome.row, context.test, context.before) };
}

export async function listProposalViews(supabase: SupabaseClient, userId: string, personaId: string): Promise<PersonaPersonalityProposal[] | null> {
  const personality = await loadPersonaPersonality(supabase, userId, personaId);
  if (personality === null) return null;
  const before = parseFields(personality.markdown);
  const rows = await listPendingProposals(supabase, userId, personaId);
  const tests = new Map((await loadTests(supabase, userId, rows.map((row) => row.experiment_id))).map((test) => [test.id, test]));
  return rows.flatMap((row) => {
    const test = tests.get(row.experiment_id);
    return test === undefined ? [] : [proposalView(row, test, before)];
  });
}
