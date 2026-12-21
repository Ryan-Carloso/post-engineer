import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';

import {
  PERSONA_PERSONALITY_AUTHORS,
  PERSONA_PERSONALITY_EVIDENCE_MAX_POSTS,
  PERSONA_PERSONALITY_FIELD_LAYERS,
  PERSONA_PERSONALITY_FIELDS_BY_TEST_VARIABLE,
  PERSONA_PERSONALITY_ITEM_MAX_LENGTH,
  PERSONA_PERSONALITY_LIST_FIELDS,
  PERSONA_PERSONALITY_LIST_MAX_ITEMS,
  PERSONA_PERSONALITY_MAX_BYTES,
  PERSONA_PERSONALITY_PROPOSAL_CATCHPHRASES_MAX,
  PERSONA_PERSONALITY_PROPOSAL_DECIDERS,
  PERSONA_PERSONALITY_PROPOSAL_MAX_FIELDS,
  PERSONA_PERSONALITY_PROPOSAL_MAX_ITEM_CHANGES,
  PERSONA_PERSONALITY_PROPOSAL_MAX_NEW_CATCHPHRASES,
  PERSONA_PERSONALITY_PROPOSAL_STATUSES,
  PERSONA_PERSONALITY_REASON_MAX_LENGTH,
  PERSONA_PERSONALITY_TEXT_FIELDS,
  PERSONA_PERSONALITY_TEXT_MAX_LENGTH,
  PERSONA_PERSONALITY_VERSION,
  PERSONA_PERSONALITY_VERSIONS_MAX_LIMIT,
  PERSONALITY_MARKDOWN_MAX_BYTES,
  PERSONA_LEARNINGS_MAX_BYTES,
  PERSONA_LEARNINGS_MAX_ITEMS,
  PERSONA_LEARNING_ITEM_MAX_LENGTH,
  PERSONA_PERSONALITY_LAYERS,
  type PersonaPersonalityLayer,
} from './persona-personality-limits.js';
import { COMPARISON_LABELS, type ExperimentVariable } from './experiment-tests-limits.js';

export * from './persona-personality-limits.js';

export function hasControlCharacter(value: string, allowNewline: boolean): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (allowNewline && code === 10) continue;
    if (code < 32 || (code >= 127 && code <= 159) || code === 0x2028 || code === 0x2029) return true;
  }
  return false;
}

const bibleText = z
  .string()
  .trim()
  .min(1)
  .max(PERSONA_PERSONALITY_TEXT_MAX_LENGTH)
  .refine((value) => !hasControlCharacter(value, true), { message: 'must be text without control characters' });

const bibleItem = z
  .string()
  .trim()
  .min(1)
  .max(PERSONA_PERSONALITY_ITEM_MAX_LENGTH)
  .refine((value) => !hasControlCharacter(value, false), { message: 'must be a single line without control characters' });

const bibleList = z.array(bibleItem).min(1).max(PERSONA_PERSONALITY_LIST_MAX_ITEMS);

const learningItem = z
  .string()
  .trim()
  .min(1)
  .max(PERSONA_LEARNING_ITEM_MAX_LENGTH)
  .refine((value) => !hasControlCharacter(value, false), { message: 'must be a single line without control characters' });

const learningsList = z
  .array(learningItem)
  .min(1)
  .max(PERSONA_LEARNINGS_MAX_ITEMS)
  .refine((items) => new TextEncoder().encode(items.join('\n')).length <= PERSONA_LEARNINGS_MAX_BYTES, {
    message: `at most ${PERSONA_LEARNINGS_MAX_BYTES} bytes`,
  });

export const PersonaPersonalitySchema = z.strictObject({
  version: z.literal(PERSONA_PERSONALITY_VERSION),
  summary: bibleText.optional(),
  backstory: bibleText.optional(),
  audience: bibleText.optional(),
  tone: bibleText.optional(),
  notes: bibleText.optional(),
  values: bibleList.optional(),
  catchphrases: bibleList.optional(),
  avoid: bibleList.optional(),
  pillars: bibleList.optional(),
  exampleHooks: bibleList.optional(),
  learnings: learningsList.optional(),
});

export type PersonaPersonality = z.infer<typeof PersonaPersonalitySchema>;

type ParsedBibleInput = { ok: true; value: PersonaPersonality } | { ok: false; error: string };

function issuePath(root: string, path: ReadonlyArray<PropertyKey>): string {
  return [root, ...path.map(String)].join('.');
}

function withoutLearnings(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const { learnings: _learnings, ...fields } = value as Record<string, unknown>;
  return fields;
}

export function parsePersonaPersonalityValue(value: unknown, root = 'bible'): ParsedBibleInput {
  const json = JSON.stringify(withoutLearnings(value));
  if (json !== undefined && new TextEncoder().encode(json).length > PERSONA_PERSONALITY_MAX_BYTES) {
    return { ok: false, error: `${root}: at most ${PERSONA_PERSONALITY_MAX_BYTES} bytes` };
  }
  const parsed = PersonaPersonalitySchema.safeParse(value);
  if (parsed.success) return { ok: true, value: parsed.data };
  const issue = parsed.error.issues[0];
  return { ok: false, error: `${issuePath(root, issue?.path ?? [])}: ${issue?.message ?? 'invalid'}` };
}

export function isPersonaPersonalityEmpty(bible: PersonaPersonality): boolean {
  return Object.keys(bible).every((key) => key === 'version');
}

export const GetPersonaPersonalityResponseSchema = z.object({
  success: z.literal(true),
  personalityMarkdown: z.string(),
  personalityUpdatedAt: z.string().nullable(),
  version: z.number().int().positive().nullable(),
});

export const PersonaPersonalityReasonSchema = z
  .string()
  .trim()
  .min(1)
  .max(PERSONA_PERSONALITY_REASON_MAX_LENGTH)
  .refine((value) => !hasControlCharacter(value, false), { message: 'must be a single line without control characters' });

const PersonalityMarkdownSchema = z
  .string()
  .refine((value) => new TextEncoder().encode(value).length <= PERSONALITY_MARKDOWN_MAX_BYTES, {
    message: `markdown: at most ${PERSONALITY_MARKDOWN_MAX_BYTES} bytes`,
  });

export const SetPersonaPersonalityBodySchema = z.strictObject({
  personaId: z.string().min(1),
  markdown: PersonalityMarkdownSchema,
  reason: PersonaPersonalityReasonSchema.optional(),
  writeId: z.string().uuid(),
});

const versionNumber = z.number().int().positive();

export const SavedPersonaPersonalityResponseSchema = z.object({
  success: z.literal(true),
  personalityMarkdown: z.string(),
  personalityUpdatedAt: z.string().nullable(),
  version: versionNumber,
});

export type SavedPersonaPersonality = z.infer<typeof SavedPersonaPersonalityResponseSchema>;

export const PersonaPersonalityAuthorSchema = z.enum(PERSONA_PERSONALITY_AUTHORS);
export type PersonaPersonalityAuthor = z.infer<typeof PersonaPersonalityAuthorSchema>;

const PersonaPersonalityVersionSchema = z.object({
  version: versionNumber,
  author: PersonaPersonalityAuthorSchema,
  reason: z.string().nullable(),
  evidencePostIds: z.array(z.string()).min(1).max(PERSONA_PERSONALITY_EVIDENCE_MAX_POSTS).nullable(),
  restoredFrom: versionNumber.nullable(),
  createdAt: z.string(),
  markdown: z.string(),
});

export type PersonaPersonalityVersion = z.infer<typeof PersonaPersonalityVersionSchema>;

export const ListPersonaPersonalityVersionsQuerySchema = z.strictObject({
  personaId: z.string().min(1),
  limit: z.coerce.number().int().min(1).max(PERSONA_PERSONALITY_VERSIONS_MAX_LIMIT).optional(),
  before: z.coerce.number().int().min(2).optional(),
});

export const ListPersonaPersonalityVersionsResponseSchema = z.object({
  success: z.literal(true),
  versions: z.array(PersonaPersonalityVersionSchema),
  nextBefore: versionNumber.nullable(),
});

export const RollbackPersonaPersonalityBodySchema = z.strictObject({
  personaId: z.string().min(1),
  version: versionNumber,
});

export const RollbackPersonaPersonalityResponseSchema = z.object({
  success: z.literal(true),
  personalityMarkdown: z.string(),
  personalityUpdatedAt: z.string(),
  version: versionNumber,
  restoredFrom: versionNumber,
});

export const getPersonaPersonality = defineEndpoint({
  method: 'GET',
  path: '/api/persona/personality',
  response: GetPersonaPersonalityResponseSchema,
});

export const setPersonaPersonality = defineEndpoint({
  method: 'PUT',
  path: '/api/persona/personality',
  body: SetPersonaPersonalityBodySchema,
  response: SavedPersonaPersonalityResponseSchema,
});

export const listPersonaPersonalityVersions = defineEndpoint({
  method: 'GET',
  path: '/api/persona/personality/versions',
  query: ListPersonaPersonalityVersionsQuerySchema,
  response: ListPersonaPersonalityVersionsResponseSchema,
});

const PERSONA_PERSONALITY_FIELDS = [...PERSONA_PERSONALITY_TEXT_FIELDS, ...PERSONA_PERSONALITY_LIST_FIELDS, 'learnings'] as const;

export type PersonaPersonalityField = (typeof PERSONA_PERSONALITY_FIELDS)[number];

const textChange = bibleText.nullable().optional();
const listChange = bibleList.nullable().optional();
const learningsChange = learningsList.nullable().optional();
const changesShape = {
  summary: textChange, backstory: textChange, audience: textChange, tone: textChange, notes: textChange,
  values: listChange, catchphrases: listChange, avoid: listChange, pillars: listChange, exampleHooks: listChange,
  learnings: learningsChange,
};
export const PersonaPersonalityChangesSchema = z
  .strictObject(changesShape)
  .refine((changes) => Object.keys(changes).length >= 1, { message: 'name at least one personality field to change' })
  .refine((changes) => Object.keys(changes).length <= PERSONA_PERSONALITY_PROPOSAL_MAX_FIELDS, {
    message: `change at most ${PERSONA_PERSONALITY_PROPOSAL_MAX_FIELDS} personality fields per proposal`,
  });

export type PersonaPersonalityChanges = z.infer<typeof PersonaPersonalityChangesSchema>;

export function changedPersonalityFields(changes: PersonaPersonalityChanges): PersonaPersonalityField[] {
  return PERSONA_PERSONALITY_FIELDS.filter((field) => changes[field] !== undefined);
}

export function personalityChangesLayer(changes: PersonaPersonalityChanges): PersonaPersonalityLayer {
  return changedPersonalityFields(changes).some((field) => PERSONA_PERSONALITY_FIELD_LAYERS[field] === 'core') ? 'core' : 'style';
}

export function proposalAutoApplies(variable: ExperimentVariable, changes: PersonaPersonalityChanges): boolean {
  const backed: readonly PersonaPersonalityField[] = PERSONA_PERSONALITY_FIELDS_BY_TEST_VARIABLE[variable];
  return changedPersonalityFields(changes).every((field) => {
    const value = changes[field];
    return backed.includes(field) && Array.isArray(value) && value.length > 0;
  });
}

export function applyPersonalityChanges(bible: PersonaPersonality | null, changes: PersonaPersonalityChanges): PersonaPersonality {
  const next: Record<string, unknown> = { ...(bible === null ? { version: PERSONA_PERSONALITY_VERSION } : bible) };
  for (const field of changedPersonalityFields(changes)) {
    const value = changes[field];
    if (value === null) delete next[field];
    else next[field] = value;
  }
  const parsed = PersonaPersonalitySchema.safeParse(next);
  if (!parsed.success) throw new Error('merged personality failed validation');
  return parsed.data;
}

function listOf(value: string | readonly string[] | undefined): readonly string[] {
  if (value === undefined) return [];
  return typeof value === 'string' ? [value] : value;
}

function itemChanges(before: readonly string[], after: readonly string[]): { added: number; removed: number } {
  const beforeSet = new Set(before.map((item) => item.toLowerCase()));
  const afterSet = new Set(after.map((item) => item.toLowerCase()));
  return {
    added: [...afterSet].filter((item) => !beforeSet.has(item)).length,
    removed: [...beforeSet].filter((item) => !afterSet.has(item)).length,
  };
}

export function proposalBoundsError(bible: PersonaPersonality | null, changes: PersonaPersonalityChanges): string | null {
  let merged: PersonaPersonality;
  try {
    merged = applyPersonalityChanges(bible, changes);
  } catch {
    return 'changes: the merged personality would be invalid';
  }
  if (isPersonaPersonalityEmpty(merged)) {
    return 'changes: a proposal cannot clear the whole personality';
  }
  for (const field of changedPersonalityFields(changes)) {
    const after = changes[field];
    const before = bible === null ? undefined : bible[field];
    if (typeof before === 'string' || typeof after === 'string') continue;
    const counted = itemChanges(listOf(before), listOf(after ?? undefined));
    if (counted.added + counted.removed > PERSONA_PERSONALITY_PROPOSAL_MAX_ITEM_CHANGES) {
      return `changes.${field}: add or remove at most ${PERSONA_PERSONALITY_PROPOSAL_MAX_ITEM_CHANGES} items per proposal`;
    }
    if (field !== 'catchphrases') continue;
    if (counted.added > PERSONA_PERSONALITY_PROPOSAL_MAX_NEW_CATCHPHRASES) {
      return `changes.catchphrases: add at most ${PERSONA_PERSONALITY_PROPOSAL_MAX_NEW_CATCHPHRASES} catchphrase per proposal`;
    }
    if (counted.added > 0 && listOf(after ?? undefined).length > PERSONA_PERSONALITY_PROPOSAL_CATCHPHRASES_MAX) {
      return `changes.catchphrases: a proposal that adds a catchphrase keeps at most ${PERSONA_PERSONALITY_PROPOSAL_CATCHPHRASES_MAX} catchphrases`;
    }
  }
  return null;
}

const proposePersonaId = z.string().min(1);
const proposeExperimentId = z.string().uuid();
export const ProposePersonaPersonalityBodySchema = z.strictObject({
  personaId: proposePersonaId,
  experimentId: proposeExperimentId,
  markdown: PersonalityMarkdownSchema,
});

const BibleFieldValueSchema = z.union([z.string(), z.array(z.string())]).nullable();

const proposalFieldName = z.enum(PERSONA_PERSONALITY_FIELDS);
const proposalFieldLayer = z.enum(PERSONA_PERSONALITY_LAYERS);
const ProposalFieldSchema = z.object({
  field: proposalFieldName, layer: proposalFieldLayer, before: BibleFieldValueSchema, after: BibleFieldValueSchema,
});

export type PersonaPersonalityProposalField = z.infer<typeof ProposalFieldSchema>;

const proposalTestId = z.string();
const proposalTestHypothesis = z.string();
const proposalTestLabel = z.enum(COMPARISON_LABELS);
const proposalTestWinner = z.string().nullable();
const proposalTestCount = z.number().int().nonnegative();
const proposalTestDifference = z.number().nullable();
const ProposalTestSchema = z.object({
  id: proposalTestId, hypothesis: proposalTestHypothesis, label: proposalTestLabel, winner: proposalTestWinner,
  pairs: proposalTestCount, postsA: proposalTestCount, postsB: proposalTestCount, difference: proposalTestDifference,
});

const proposalId = z.string();
const proposalPersonaId = z.string();
const proposalExperimentId = z.string();
const proposalLayer = z.enum(PERSONA_PERSONALITY_LAYERS);
const proposalStatus = z.enum(PERSONA_PERSONALITY_PROPOSAL_STATUSES);
const proposalReasonText = z.string();
const proposalDecidedBy = z.enum(PERSONA_PERSONALITY_PROPOSAL_DECIDERS).nullable();
const proposalAppliedVersion = versionNumber.nullable();
const proposalCreatedAt = z.string();
const proposalDecidedAt = z.string().nullable();
const proposalFields = z.array(ProposalFieldSchema);
const PersonaPersonalityProposalSchema = z.object({
  id: proposalId, personaId: proposalPersonaId, experimentId: proposalExperimentId, layer: proposalLayer,
  status: proposalStatus, reason: proposalReasonText, decidedBy: proposalDecidedBy,
  appliedVersion: proposalAppliedVersion, createdAt: proposalCreatedAt, decidedAt: proposalDecidedAt,
  fields: proposalFields, test: ProposalTestSchema,
});

export type PersonaPersonalityProposal = z.infer<typeof PersonaPersonalityProposalSchema>;

const proposalResponseSuccess = z.literal(true);
export const PersonaPersonalityProposalResponseSchema = z.object({
  success: proposalResponseSuccess, proposal: PersonaPersonalityProposalSchema,
});
const proposalsList = z.array(PersonaPersonalityProposalSchema);
export const ListPersonaPersonalityProposalsQuerySchema = z.strictObject({ personaId: z.string().uuid() });
export const ListPersonaPersonalityProposalsResponseSchema = z.object({
  success: proposalResponseSuccess, proposals: proposalsList,
});
export const proposePersonaPersonalityChange = defineEndpoint({
  method: 'POST', path: '/api/persona/personality/proposals',
  body: ProposePersonaPersonalityBodySchema, response: PersonaPersonalityProposalResponseSchema,
});

