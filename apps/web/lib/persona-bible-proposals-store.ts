import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  PERSONA_BIBLE_EVIDENCE_MAX_POSTS,
  PERSONA_BIBLE_LAYERS,
  PERSONA_BIBLE_PROPOSAL_DECIDERS,
  PERSONA_BIBLE_PROPOSAL_STATUSES,
  PERSONA_BIBLE_PROPOSALS_LIST_LIMIT,
  PersonaBibleChangesSchema,
  parsePersonaBibleValue,
  type PersonaBible,
  type PersonaBibleChanges,
  type PersonaBibleLayer,
} from '@/lib/contracts/persona-bible';
import { linkedPosts } from '@/lib/experiments/ab-run';

const ProposalRowSchema = z.object({
  id: z.string().min(1),
  persona_id: z.string().min(1),
  experiment_id: z.string().min(1),
  changes: PersonaBibleChangesSchema,
  layer: z.enum(PERSONA_BIBLE_LAYERS),
  status: z.enum(PERSONA_BIBLE_PROPOSAL_STATUSES),
  reason: z.string().min(1),
  decided_by: z.enum(PERSONA_BIBLE_PROPOSAL_DECIDERS).nullable(),
  applied_version: z.number().int().positive().nullable(),
  created_at: z.string(),
  decided_at: z.string().nullable(),
});

export type ProposalRow = z.infer<typeof ProposalRowSchema>;

const PROPOSAL_COLUMNS = 'id, persona_id, experiment_id, changes, layer, status, reason, decided_by, applied_version, created_at, decided_at';

const PersonaRowSchema = z.object({
  is_real_person: z.boolean(),
  bible: z.unknown(),
  bible_updated_at: z.string().nullable(),
});

export interface ProposalPersona {
  isRealPerson: boolean;
  bible: PersonaBible | null;
  bibleUpdatedAt: string | null;
}

export type ProposeOutcome =
  | { kind: 'proposed'; row: ProposalRow }
  | { kind: 'persona_not_found' }
  | { kind: 'test_not_eligible' }
  | { kind: 'test_used' };

export type DecideProposalOutcome =
  | { kind: 'decided'; row: ProposalRow }
  | { kind: 'not_found' }
  | { kind: 'already_decided' }
  | { kind: 'bible_changed' };

export interface ProposalDecision {
  proposalId: string;
  decidedBy: (typeof PERSONA_BIBLE_PROPOSAL_DECIDERS)[number];
  bible: PersonaBible | null;
  baseBibleUpdatedAt: string | null;
  reason: string | null;
  evidencePostIds: string[] | null;
}

const RPC_CODES = { notFound: 'PT404', notEligible: 'PT422', conflict: 'PT409', stale: 'PT412' } as const;

function parseRows(data: unknown, what: string): ProposalRow[] {
  const rows = z.array(ProposalRowSchema).safeParse(data);
  if (!rows.success) throw new Error(`${what} returned an unexpected shape: ${z.prettifyError(rows.error)}`);
  return rows.data;
}

function singleRow(data: unknown, what: string): ProposalRow {
  const [row] = parseRows(data, what);
  if (row === undefined) throw new Error(`${what} returned no row`);
  return row;
}

export async function loadProposalPersona(supabase: SupabaseClient, userId: string, personaId: string): Promise<ProposalPersona | null> {
  const { data, error } = await supabase
    .from('personas')
    .select('is_real_person, bible, bible_updated_at')
    .eq('id', personaId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new Error(`proposal persona read failed: ${error.message}`);
  if (data === null) return null;
  const row = PersonaRowSchema.safeParse(data);
  if (!row.success) throw new Error('proposal persona returned an unexpected shape');
  if (row.data.bible === null) return { isRealPerson: row.data.is_real_person, bible: null, bibleUpdatedAt: row.data.bible_updated_at };
  const bible = parsePersonaBibleValue(row.data.bible, 'bible');
  if (!bible.ok) throw new Error(`the stored persona bible is invalid: ${bible.error}`);
  return { isRealPerson: row.data.is_real_person, bible: bible.value, bibleUpdatedAt: row.data.bible_updated_at };
}

export async function insertProposal(
  supabase: SupabaseClient,
  userId: string,
  proposal: { personaId: string; experimentId: string; changes: PersonaBibleChanges; layer: PersonaBibleLayer; reason: string },
): Promise<ProposeOutcome> {
  const { data, error } = await supabase.rpc('propose_persona_bible_change', {
    p_user_id: userId,
    p_persona_id: proposal.personaId,
    p_experiment_id: proposal.experimentId,
    p_changes: proposal.changes,
    p_layer: proposal.layer,
    p_reason: proposal.reason,
  });
  if (error?.code === RPC_CODES.notFound) return { kind: 'persona_not_found' };
  if (error?.code === RPC_CODES.notEligible) return { kind: 'test_not_eligible' };
  if (error?.code === RPC_CODES.conflict) return { kind: 'test_used' };
  if (error) throw new Error(`bible proposal insert failed: ${error.message}`);
  return { kind: 'proposed', row: singleRow(data, 'propose_persona_bible_change') };
}

export async function decideProposal(supabase: SupabaseClient, userId: string, decision: ProposalDecision): Promise<DecideProposalOutcome> {
  const { data, error } = await supabase.rpc('decide_persona_bible_proposal', {
    p_user_id: userId,
    p_proposal_id: decision.proposalId,
    p_decided_by: decision.decidedBy,
    p_bible: decision.bible,
    p_base_bible_updated_at: decision.baseBibleUpdatedAt,
    p_reason: decision.reason,
    p_evidence_post_ids: decision.evidencePostIds,
  });
  if (error?.code === RPC_CODES.notFound) return { kind: 'not_found' };
  if (error?.code === RPC_CODES.conflict) return { kind: 'already_decided' };
  if (error?.code === RPC_CODES.stale) return { kind: 'bible_changed' };
  if (error) throw new Error(`bible proposal decision failed: ${error.message}`);
  return { kind: 'decided', row: singleRow(data, 'decide_persona_bible_proposal') };
}

export async function loadProposal(supabase: SupabaseClient, userId: string, proposalId: string): Promise<ProposalRow | null> {
  const { data, error } = await supabase
    .from('persona_bible_proposals')
    .select(PROPOSAL_COLUMNS)
    .eq('id', proposalId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new Error(`bible proposal read failed: ${error.message}`);
  return data === null ? null : singleRow([data], 'bible proposal read');
}

export async function listPendingProposals(supabase: SupabaseClient, userId: string, personaId: string): Promise<ProposalRow[]> {
  const { data, error } = await supabase
    .from('persona_bible_proposals')
    .select(PROPOSAL_COLUMNS)
    .eq('user_id', userId)
    .eq('persona_id', personaId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(PERSONA_BIBLE_PROPOSALS_LIST_LIMIT);
  if (error) throw new Error(`bible proposal list failed: ${error.message}`);
  return parseRows(data, 'bible proposal list');
}

export async function testEvidencePostIds(supabase: SupabaseClient, userId: string, testId: string): Promise<string[] | null> {
  const perArm = PERSONA_BIBLE_EVIDENCE_MAX_POSTS / 2;
  const published = (await linkedPosts(supabase, userId, testId))
    .flatMap((post) => (post.publishedAt === null ? [] : [{ ...post, publishedAt: post.publishedAt }]))
    .sort((left, right) => left.publishedAt.localeCompare(right.publishedAt) || left.id.localeCompare(right.id));
  const ids = (['a', 'b'] as const).flatMap((arm) => published.filter((post) => post.arm === arm).slice(0, perArm).map((post) => post.id));
  return ids.length === 0 ? null : ids;
}
