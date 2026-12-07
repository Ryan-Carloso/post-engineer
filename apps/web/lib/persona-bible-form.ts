import {
  PERSONA_BIBLE_LIST_FIELDS,
  PERSONA_BIBLE_TEXT_FIELDS,
  PERSONA_BIBLE_VERSION,
  type PersonaBible,
  type PersonaBibleListField,
  type PersonaBibleTextField,
} from './contracts/persona-bible';

export type PersonaBibleDraft = Record<PersonaBibleTextField | PersonaBibleListField, string>;

export const PERSONA_BIBLE_FIELD_ORDER = [
  'summary',
  'backstory',
  'audience',
  'tone',
  'values',
  'catchphrases',
  'avoid',
  'pillars',
  'exampleHooks',
  'notes',
] as const satisfies ReadonlyArray<keyof PersonaBibleDraft>;

const LIST_FIELDS: ReadonlySet<string> = new Set(PERSONA_BIBLE_LIST_FIELDS);

export function isListField(field: keyof PersonaBibleDraft): field is PersonaBibleListField {
  return LIST_FIELDS.has(field);
}

function emptyBibleDraft(): PersonaBibleDraft {
  return Object.fromEntries(PERSONA_BIBLE_FIELD_ORDER.map((field) => [field, ''])) as PersonaBibleDraft;
}

export function bibleToDraft(bible: PersonaBible | null): PersonaBibleDraft {
  const draft = emptyBibleDraft();
  if (bible === null) return draft;
  for (const field of PERSONA_BIBLE_TEXT_FIELDS) draft[field] = bible[field] ?? '';
  for (const field of PERSONA_BIBLE_LIST_FIELDS) draft[field] = (bible[field] ?? []).join('\n');
  return draft;
}

export function draftToBible(draft: PersonaBibleDraft): PersonaBible | null {
  const bible: Record<string, unknown> = { version: PERSONA_BIBLE_VERSION };
  for (const field of PERSONA_BIBLE_TEXT_FIELDS) {
    const value = draft[field].trim();
    if (value.length > 0) bible[field] = value;
  }
  for (const field of PERSONA_BIBLE_LIST_FIELDS) {
    const items = draft[field].split('\n').map((item) => item.trim()).filter((item) => item.length > 0);
    if (items.length > 0) bible[field] = items;
  }
  return Object.keys(bible).length === 1 ? null : (bible as PersonaBible);
}
