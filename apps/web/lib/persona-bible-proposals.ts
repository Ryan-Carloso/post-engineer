import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  PERSONA_BIBLE_FIELD_LAYERS,
  PERSONA_BIBLE_REASON_MAX_LENGTH,
  applyBibleChanges,
  bibleChangesLayer,
  changedBibleFields,
  isPersonaBibleEmpty,
  parsePersonaBibleValue,
  proposalAutoApplies,
  proposalBoundsError,
  type PersonaBible,
  type PersonaBibleProposal,
  type ProposePersonaBibleBodySchema,
} from '@/lib/contracts/persona-bible';
import type { ExperimentTest } from '@/lib/contracts/experiment-tests';
import { logger } from '@/lib/logger';
import type { z } from 'zod';
import { loadTest, loadTests } from '@/lib/experiments/ab-tests-store';
import {
  decideProposal,
  insertProposal,
  listPendingProposals,
  loadProposal,
  loadProposalPersona,
  testEvidencePostIds,
  type ProposalPersona,
  type ProposalRow,
} from '@/lib/persona-bible-proposals-store';

type ProposeBody = z.infer<typeof ProposePersonaBibleBodySchema>;

export type ProposeResult =
  | { kind: 'proposed'; proposal: PersonaBibleProposal }
  | { kind: 'persona_not_found' }
  | { kind: 'invalid'; field: string; message: string }
  | { kind: 'test_used' };

export type DecideResult =
  | { kind: 'decided'; proposal: PersonaBibleProposal }
  | { kind: 'not_found' }
  | { kind: 'already_decided' }
  | { kind: 'bible_changed' }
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
  const room = PERSONA_BIBLE_REASON_MAX_LENGTH - APPROVED_SUFFIX.length;
  const cut = reason.slice(0, room);
  const last = cut.charCodeAt(cut.length - 1);
  return `${last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut}${APPROVED_SUFFIX}`;
}

function eligible(test: ExperimentTest | null, personaId: string): test is ExperimentTest {
  return test !== null && test.personaId === personaId && test.status === 'finished' && test.result !== null && test.result.label === 'clear' && test.result.leader !== null;
}

function proposalView(row: ProposalRow, test: ExperimentTest, before: PersonaBible | null): PersonaBibleProposal {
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
    fields: changedBibleFields(row.changes).map((field) => ({
      field,
      layer: PERSONA_BIBLE_FIELD_LAYERS[field],
      before: before === null || before[field] === undefined ? null : before[field],
      after: row.changes[field] === undefined ? null : row.changes[field],
    })),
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

function mergedBible(persona: ProposalPersona, row: Pick<ProposalRow, 'changes'>): { ok: true; bible: PersonaBible } | { ok: false; message: string } {
  let merged: PersonaBible;
  try {
    merged = applyBibleChanges(persona.bible, row.changes);
  } catch {
    return { ok: false, message: 'changes: the merged bible would be invalid' };
  }
  if (isPersonaBibleEmpty(merged)) return { ok: false, message: 'changes: a proposal cannot clear the whole bible' };
  const checked = parsePersonaBibleValue(merged, 'bible');
  return checked.ok ? { ok: true, bible: checked.value } : { ok: false, message: checked.error };
}

async function applyAs(
  supabase: SupabaseClient,
  userId: string,
  apply: { row: ProposalRow; test: ExperimentTest; persona: ProposalPersona; bible: PersonaBible; decidedBy: 'owner' | 'auto' },
): Promise<DecideResult> {
  const reason = apply.decidedBy === 'owner' ? approvedReason(apply.row.reason) : apply.row.reason;
  const evidence = await testEvidencePostIds(supabase, userId, apply.test.id);
  const outcome = await decideProposal(supabase, userId, {
    proposalId: apply.row.id,
    decidedBy: apply.decidedBy,
    bible: apply.bible,
    baseBibleUpdatedAt: apply.persona.bibleUpdatedAt,
    reason,
    evidencePostIds: evidence.length === 0 ? null : evidence,
  });
  if (outcome.kind !== 'decided') return outcome;
  return { kind: 'decided', proposal: proposalView(outcome.row, apply.test, apply.persona.bible) };
}

export async function proposeBibleChange(supabase: SupabaseClient, userId: string, body: ProposeBody): Promise<ProposeResult> {
  const persona = await loadProposalPersona(supabase, userId, body.personaId);
  if (persona === null) return { kind: 'persona_not_found' };
  const test = await loadTest(supabase, userId, body.experimentId);
  if (!eligible(test, body.personaId)) return { kind: 'invalid', field: 'experimentId', message: NOT_ELIGIBLE };
  const bounds = proposalBoundsError(persona.bible, body.changes);
  if (bounds !== null) return { kind: 'invalid', field: 'changes', message: bounds };
  const merged = mergedBible(persona, body);
  if (!merged.ok) return { kind: 'invalid', field: 'changes', message: merged.message };
  const layer = bibleChangesLayer(body.changes);
  const inserted = await insertProposal(supabase, userId, {
    personaId: body.personaId,
    experimentId: test.id,
    changes: body.changes,
    layer,
    reason: proposalReason(test),
  });
  if (inserted.kind === 'persona_not_found' || inserted.kind === 'test_used') return inserted;
  if (inserted.kind === 'test_not_eligible') return { kind: 'invalid', field: 'experimentId', message: NOT_ELIGIBLE };
  const pending: ProposeResult = { kind: 'proposed', proposal: proposalView(inserted.row, test, persona.bible) };
  if (layer !== 'style' || !proposalAutoApplies(test.variable, body.changes)) return pending;
  const applied = await applyAs(supabase, userId, { row: inserted.row, test, persona, bible: merged.bible, decidedBy: 'auto' });
  if (applied.kind === 'decided') return { kind: 'proposed', proposal: applied.proposal };
  logger.warn('[persona-bible-proposals] auto-apply left the proposal pending', { proposalId: inserted.row.id, outcome: applied.kind });
  return pending;
}

async function pendingContext(supabase: SupabaseClient, userId: string, proposalId: string) {
  const row = await loadProposal(supabase, userId, proposalId);
  if (row === null) return null;
  const [test, persona] = await Promise.all([loadTest(supabase, userId, row.experiment_id), loadProposalPersona(supabase, userId, row.persona_id)]);
  if (test === null || persona === null) return null;
  return { row, test, persona };
}

export async function approveProposal(supabase: SupabaseClient, userId: string, proposalId: string): Promise<DecideResult> {
  const context = await pendingContext(supabase, userId, proposalId);
  if (context === null) return { kind: 'not_found' };
  if (context.row.status !== 'pending') return { kind: 'already_decided' };
  const merged = mergedBible(context.persona, context.row);
  if (!merged.ok) return { kind: 'invalid', message: merged.message };
  return applyAs(supabase, userId, { ...context, bible: merged.bible, decidedBy: 'owner' });
}

export async function rejectProposal(supabase: SupabaseClient, userId: string, proposalId: string): Promise<DecideResult> {
  const context = await pendingContext(supabase, userId, proposalId);
  if (context === null) return { kind: 'not_found' };
  if (context.row.status !== 'pending') return { kind: 'already_decided' };
  const outcome = await decideProposal(supabase, userId, {
    proposalId,
    decidedBy: 'owner',
    bible: null,
    baseBibleUpdatedAt: null,
    reason: null,
    evidencePostIds: null,
  });
  if (outcome.kind !== 'decided') return outcome;
  return { kind: 'decided', proposal: proposalView(outcome.row, context.test, context.persona.bible) };
}

export async function listProposalViews(supabase: SupabaseClient, userId: string, personaId: string): Promise<PersonaBibleProposal[] | null> {
  const persona = await loadProposalPersona(supabase, userId, personaId);
  if (persona === null) return null;
  const rows = await listPendingProposals(supabase, userId, personaId);
  const tests = new Map((await loadTests(supabase, userId, rows.map((row) => row.experiment_id))).map((test) => [test.id, test]));
  return rows.flatMap((row) => {
    const test = tests.get(row.experiment_id);
    return test === undefined ? [] : [proposalView(row, test, persona.bible)];
  });
}
