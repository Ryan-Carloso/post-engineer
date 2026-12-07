import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';

import {
  PERSONA_BIBLE_ITEM_MAX_LENGTH,
  PERSONA_BIBLE_LIST_FIELDS,
  PERSONA_BIBLE_LIST_MAX_ITEMS,
  PERSONA_BIBLE_MAX_BYTES,
  PERSONA_BIBLE_TEXT_FIELDS,
  PERSONA_BIBLE_TEXT_MAX_LENGTH,
  PERSONA_BIBLE_VERSION,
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

const SetPersonaBibleBodySchema = z.strictObject({
  personaId: z.string().min(1),
  bible: PersonaBibleSchema.nullable(),
});

export const SetPersonaBibleResponseSchema = z.object({
  success: z.literal(true),
  bible: PersonaBibleSchema.nullable(),
  bibleUpdatedAt: z.string().nullable(),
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
