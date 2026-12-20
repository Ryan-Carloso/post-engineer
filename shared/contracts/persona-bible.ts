import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';

import {
  PERSONA_BIBLE_AUTHORS,
  PERSONA_BIBLE_EVIDENCE_MAX_POSTS,
  PERSONA_BIBLE_ITEM_MAX_LENGTH,
  PERSONA_BIBLE_LIST_FIELDS,
  PERSONA_BIBLE_LIST_MAX_ITEMS,
  PERSONA_BIBLE_MAX_BYTES,
  PERSONA_BIBLE_REASON_MAX_LENGTH,
  PERSONA_BIBLE_TEXT_FIELDS,
  PERSONA_BIBLE_TEXT_MAX_LENGTH,
  PERSONA_BIBLE_VERSION,
  PERSONA_BIBLE_VERSIONS_MAX_LIMIT,
} from './persona-bible-limits.js';

export * from './persona-bible-limits.js';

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
  .max(PERSONA_BIBLE_TEXT_MAX_LENGTH)
  .refine((value) => !hasControlCharacter(value, true), { message: 'must be text without control characters' });

const bibleItem = z
  .string()
  .trim()
  .min(1)
  .max(PERSONA_BIBLE_ITEM_MAX_LENGTH)
  .refine((value) => !hasControlCharacter(value, false), { message: 'must be a single line without control characters' });

const bibleList = z.array(bibleItem).min(1).max(PERSONA_BIBLE_LIST_MAX_ITEMS);

export const PersonaBibleSchema = z.strictObject({
  version: z.literal(PERSONA_BIBLE_VERSION),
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
});

export type PersonaBible = z.infer<typeof PersonaBibleSchema>;
export type PersonaBibleTextField = (typeof PERSONA_BIBLE_TEXT_FIELDS)[number];
export type PersonaBibleListField = (typeof PERSONA_BIBLE_LIST_FIELDS)[number];

type ParsedBibleInput = { ok: true; value: PersonaBible } | { ok: false; error: string };

function issuePath(root: string, path: ReadonlyArray<PropertyKey>): string {
  return [root, ...path.map(String)].join('.');
}

export function parsePersonaBibleValue(value: unknown, root = 'bible'): ParsedBibleInput {
  const json = JSON.stringify(value);
  if (json !== undefined && new TextEncoder().encode(json).length > PERSONA_BIBLE_MAX_BYTES) {
    return { ok: false, error: `${root}: at most ${PERSONA_BIBLE_MAX_BYTES} bytes` };
  }
  const parsed = PersonaBibleSchema.safeParse(value);
  if (parsed.success) return { ok: true, value: parsed.data };
  const issue = parsed.error.issues[0];
  return { ok: false, error: `${issuePath(root, issue?.path ?? [])}: ${issue?.message ?? 'invalid'}` };
}

export function isPersonaBibleEmpty(bible: PersonaBible): boolean {
  return Object.keys(bible).every((key) => key === 'version');
}

export const GetPersonaBibleResponseSchema = z.object({
  success: z.literal(true),
  bible: PersonaBibleSchema.nullable(),
  bibleUpdatedAt: z.string().nullable(),
});

export const PersonaBibleReasonSchema = z
  .string()
  .trim()
  .min(1)
  .max(PERSONA_BIBLE_REASON_MAX_LENGTH)
  .refine((value) => !hasControlCharacter(value, false), { message: 'must be a single line without control characters' });

const SetPersonaBibleBodySchema = z.strictObject({
  personaId: z.string().min(1),
  bible: PersonaBibleSchema.nullable(),
  reason: PersonaBibleReasonSchema.optional(),
});

export const SetPersonaBibleResponseSchema = z.object({
  success: z.literal(true),
  bible: PersonaBibleSchema.nullable(),
  bibleUpdatedAt: z.string().nullable(),
});

export const SavedPersonaBibleResponseSchema = SetPersonaBibleResponseSchema.extend({
  version: z.number().int().positive().nullable(),
});

const versionNumber = z.number().int().positive();

export const PersonaBibleAuthorSchema = z.enum(PERSONA_BIBLE_AUTHORS);
export type PersonaBibleAuthor = z.infer<typeof PersonaBibleAuthorSchema>;

export const PersonaBibleVersionSchema = z.object({
  version: versionNumber,
  author: PersonaBibleAuthorSchema,
  reason: z.string().nullable(),
  evidencePostIds: z.array(z.string()).min(1).max(PERSONA_BIBLE_EVIDENCE_MAX_POSTS).nullable(),
  restoredFrom: versionNumber.nullable(),
  createdAt: z.string(),
  bible: PersonaBibleSchema,
});

export type PersonaBibleVersion = z.infer<typeof PersonaBibleVersionSchema>;

export const ListPersonaBibleVersionsQuerySchema = z.strictObject({
  personaId: z.string().min(1),
  limit: z.coerce.number().int().min(1).max(PERSONA_BIBLE_VERSIONS_MAX_LIMIT).optional(),
  before: z.coerce.number().int().min(2).optional(),
});

export const ListPersonaBibleVersionsResponseSchema = z.object({
  success: z.literal(true),
  versions: z.array(PersonaBibleVersionSchema),
  nextBefore: versionNumber.nullable(),
});

export const RollbackPersonaBibleBodySchema = z.strictObject({
  personaId: z.string().min(1),
  version: versionNumber,
});

export const RollbackPersonaBibleResponseSchema = z.object({
  success: z.literal(true),
  bible: PersonaBibleSchema,
  bibleUpdatedAt: z.string(),
  version: versionNumber,
  restoredFrom: versionNumber,
});

export const getPersonaBible = defineEndpoint({
  method: 'GET',
  path: '/api/persona/bible',
  response: GetPersonaBibleResponseSchema,
});

export const setPersonaBible = defineEndpoint({
  method: 'PUT',
  path: '/api/persona/bible',
  body: SetPersonaBibleBodySchema,
  response: SetPersonaBibleResponseSchema,
});

export const listPersonaBibleVersions = defineEndpoint({
  method: 'GET',
  path: '/api/persona/bible/versions',
  query: ListPersonaBibleVersionsQuerySchema,
  response: ListPersonaBibleVersionsResponseSchema,
});

export const rollbackPersonaBible = defineEndpoint({
  method: 'POST',
  path: '/api/persona/bible/rollback',
  body: RollbackPersonaBibleBodySchema,
  response: RollbackPersonaBibleResponseSchema,
});
