import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  PERSONA_PERSONALITY_EVIDENCE_MAX_POSTS,
  PERSONA_PERSONALITY_LAYERS,
  PERSONA_PERSONALITY_PROPOSAL_DECIDERS,
  PERSONA_PERSONALITY_PROPOSAL_STATUSES,
  PERSONA_PERSONALITY_PROPOSALS_LIST_LIMIT,
  PersonaPersonalityChangesSchema,
  type PersonaPersonalityChanges,
  type PersonaPersonalityLayer,
} from '@/lib/contracts/persona-personality';
import { linkedPosts } from '@/lib/experiments/ab-run';

const ProposalRowSchema = z.object({
  id: z.string().min(1),
  persona_id: z.string().min(1),
  experiment_id: z.string().min(1),
  changes: PersonaPersonalityChangesSchema,
  layer: z.enum(PERSONA_PERSONALITY_LAYERS),
  status: z.enum(PERSONA_PERSONALITY_PROPOSAL_STATUSES),
  reason: z.string().min(1),
  decided_by: z.enum(PERSONA_PERSONALITY_PROPOSAL_DECIDERS).nullable(),
  applied_version: z.number().int().positive().nullable(),
  created_at: z.string(),
  decided_at: z.string().nullable(),
  proposed_markdown: z.string().min(1),
  base_version: z.number().int().positive().nullable(),
});

export type ProposalRow = z.infer<typeof ProposalRowSchema>;

const PROPOSAL_COLUMNS =
  'id, persona_id, experiment_id, changes, layer, status, reason, decided_by, applied_version, created_at, decided_at, proposed_markdown, base_version';

export type ProposeOutcome =
  | { kind: 'proposed'; row: ProposalRow }
  | { kind: 'persona_not_found' }
  | { kind: 'test_not_eligible' }
  | { kind: 'test_used' };

export type DecideProposalOutcome =
  | { kind: 'decided'; row: ProposalRow }
  | { kind: 'not_found' }
  | { kind: 'already_decided' };

function proposalRowFrom(data: unknown, what: string): ProposalRow {
  const rows = z.array(ProposalRowSchema).safeParse(data);
  if (!rows.success) throw new Error(`${what} returned an unexpected shape: ${z.prettifyError(rows.error)}`);
  const [row] = rows.data;
  if (row === undefined) throw new Error(`${what} returned no row`);
  return row;
}

export async function insertProposal(
  supabase: SupabaseClient,
  userId: string,
  proposal: {
    personaId: string;
    experimentId: string;
    changes: PersonaPersonalityChanges;
    layer: PersonaPersonalityLayer;
    reason: string;
    proposedMarkdown: string;
    baseVersion: number | null;
  },
): Promise<ProposeOutcome> {
  const { data, error } = await supabase
    .from('persona_personality_proposals')
    .insert({
      user_id: userId,
      persona_id: proposal.personaId,
      experiment_id: proposal.experimentId,
      changes: proposal.changes,
      layer: proposal.layer,
      status: 'pending',
      reason: proposal.reason,
      proposed_markdown: proposal.proposedMarkdown,
      base_version: proposal.baseVersion,
    })
    .select(PROPOSAL_COLUMNS)
    .single();
  if (error?.code === '23505') return { kind: 'test_used' };
  if (error?.code === '23503') return { kind: 'test_not_eligible' };
  if (error) throw new Error(`personality proposal insert failed: ${error.message}`);
  return { kind: 'proposed', row: proposalRowFrom([data], 'personality proposal insert') };
}

export async function loadProposal(supabase: SupabaseClient, userId: string, proposalId: string): Promise<ProposalRow | null> {
  const { data, error } = await supabase
    .from('persona_personality_proposals')
    .select(PROPOSAL_COLUMNS)
    .eq('id', proposalId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new Error(`personality proposal read failed: ${error.message}`);
  if (data === null) return null;
  const parsed = ProposalRowSchema.safeParse(data);
  if (!parsed.success) throw new Error(`personality proposal read returned an unexpected shape: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

export async function listPendingProposals(supabase: SupabaseClient, userId: string, personaId: string): Promise<ProposalRow[]> {
  const { data, error } = await supabase
    .from('persona_personality_proposals')
    .select(PROPOSAL_COLUMNS)
    .eq('user_id', userId)
    .eq('persona_id', personaId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(PERSONA_PERSONALITY_PROPOSALS_LIST_LIMIT);
  if (error) throw new Error(`personality proposal list failed: ${error.message}`);
  const rows = z.array(ProposalRowSchema).safeParse(data);
  if (!rows.success) throw new Error(`personality proposal list returned an unexpected shape: ${z.prettifyError(rows.error)}`);
  return rows.data;
}

export async function markProposalApplied(
  supabase: SupabaseClient,
  userId: string,
  proposalId: string,
  decidedBy: (typeof PERSONA_PERSONALITY_PROPOSAL_DECIDERS)[number],
  appliedVersion: number,
): Promise<DecideProposalOutcome> {
  const { data, error } = await supabase
    .from('persona_personality_proposals')
    .update({ status: 'applied', decided_by: decidedBy, decided_at: new Date().toISOString(), applied_version: appliedVersion })
    .eq('id', proposalId)
    .eq('user_id', userId)
    .eq('status', 'pending')
    .select(PROPOSAL_COLUMNS)
    .maybeSingle();
  if (error) throw new Error(`personality proposal apply failed: ${error.message}`);
  if (data === null) {
    const existing = await loadProposal(supabase, userId, proposalId);
    return existing === null ? { kind: 'not_found' } : { kind: 'already_decided' };
  }
  return { kind: 'decided', row: proposalRowFrom([data], 'personality proposal apply') };
}

export async function markProposalRejected(supabase: SupabaseClient, userId: string, proposalId: string): Promise<DecideProposalOutcome> {
  const { data, error } = await supabase
    .from('persona_personality_proposals')
    .update({ status: 'rejected', decided_by: 'owner', decided_at: new Date().toISOString(), applied_version: null })
    .eq('id', proposalId)
    .eq('user_id', userId)
    .eq('status', 'pending')
    .select(PROPOSAL_COLUMNS)
    .maybeSingle();
  if (error) throw new Error(`personality proposal reject failed: ${error.message}`);
  if (data === null) {
    const existing = await loadProposal(supabase, userId, proposalId);
    return existing === null ? { kind: 'not_found' } : { kind: 'already_decided' };
  }
  return { kind: 'decided', row: proposalRowFrom([data], 'personality proposal reject') };
}

export async function testEvidencePostIds(supabase: SupabaseClient, userId: string, testId: string): Promise<string[]> {
  const perArm = PERSONA_PERSONALITY_EVIDENCE_MAX_POSTS / 2;
  const published = (await linkedPosts(supabase, userId, testId))
    .flatMap((post) => (post.publishedAt === null ? [] : [{ ...post, publishedAt: post.publishedAt }]))
    .sort((left, right) => left.publishedAt.localeCompare(right.publishedAt) || left.id.localeCompare(right.id));
  return (['a', 'b'] as const).flatMap((arm) =>
    published
      .filter((post) => post.arm === arm)
      .slice(0, perArm)
      .map((post) => post.id),
  );
}
