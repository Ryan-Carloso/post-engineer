import {
  parsePersonaPersonalityValue,
  type PersonaPersonality,
  type PersonaPersonalityField,
} from './persona-personality.js';
import {
  PERSONALITY_MARKDOWN_MAX_BYTES,
  PERSONA_PERSONALITY_LIST_FIELDS,
  PERSONA_PERSONALITY_TEXT_FIELDS,
  PERSONA_PERSONALITY_VERSION,
} from './persona-personality-limits.js';

export { PERSONALITY_MARKDOWN_MAX_BYTES } from './persona-personality-limits.js';

export const PERSONA_PERSONALITY_FIELD_ORDER = [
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
  'learnings',
] as const satisfies ReadonlyArray<PersonaPersonalityField>;

export type PersonaPersonalityFieldDiff = {
  field: PersonaPersonalityField;
  before: string | string[] | null;
  after: string | string[] | null;
};

const PERSONALITY_TITLE = '# Personality';

const FIELD_LABELS: Record<(typeof PERSONA_PERSONALITY_FIELD_ORDER)[number], string> = {
  summary: 'Summary',
  backstory: 'Backstory',
  audience: 'Audience',
  tone: 'Tone',
  values: 'Values',
  catchphrases: 'Catchphrases',
  avoid: 'Avoid',
  pillars: 'Pillars',
  exampleHooks: 'Example hooks',
  notes: 'Notes',
  learnings: 'Learnings',
};

const LABEL_TO_FIELD = new Map<string, PersonaPersonalityField>(
  PERSONA_PERSONALITY_FIELD_ORDER.map((field) => [FIELD_LABELS[field], field]),
);

const TEXT_FIELDS: ReadonlySet<PersonaPersonalityField> = new Set(PERSONA_PERSONALITY_TEXT_FIELDS);
const LIST_FIELDS: ReadonlySet<PersonaPersonalityField> = new Set(PERSONA_PERSONALITY_LIST_FIELDS);
const LEARNINGS_BYTES = 8192;
const LEARNINGS_MAX_ITEMS = 40;

const HEADING_LIKE = /^#{1,6}\s/;
const ESCAPABLE_HEADING = /^\\*#{1,6}\s/;

function escapeTextValue(value: string): string {
  return value
    .split('\n')
    .map((line) => (ESCAPABLE_HEADING.test(line) ? `\\${line}` : line))
    .join('\n');
}

function unescapeTextLine(line: string): string {
  return line.startsWith('\\') && ESCAPABLE_HEADING.test(line.slice(1)) ? line.slice(1) : line;
}

export function renderPersonaPersonalityMarkdown(bible: PersonaPersonality | null): string {
  const blocks: string[] = [PERSONALITY_TITLE];
  if (bible !== null) {
    for (const field of PERSONA_PERSONALITY_FIELD_ORDER) {
      const value = bible[field];
      if (value === undefined) continue;
      if (typeof value === 'string') {
        if (value === '') continue;
        blocks.push(`## ${FIELD_LABELS[field]}\n\n${escapeTextValue(value)}`);
      } else {
        if (value.length === 0) continue;
        const items = value.map((item) => `- ${item}`).join('\n');
        blocks.push(`## ${FIELD_LABELS[field]}\n\n${items}`);
      }
    }
  }
  return `${blocks.join('\n\n')}\n`;
}

type ParsedPersonalityMarkdown =
  | { ok: true; value: PersonaPersonality | null }
  | { ok: false; error: string };

function markdownError(error: string): ParsedPersonalityMarkdown {
  return { ok: false, error };
}

export function parsePersonaPersonalityMarkdown(markdown: string): ParsedPersonalityMarkdown {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  if (new TextEncoder().encode(normalized).length > PERSONALITY_MARKDOWN_MAX_BYTES) {
    return markdownError(`markdown: at most ${PERSONALITY_MARKDOWN_MAX_BYTES} bytes`);
  }

  const lines = normalized.split('\n');
  const firstContentIndex = lines.findIndex((line) => line.trim() !== '');
  if (firstContentIndex === -1) return { ok: true, value: null };

  let startIndex = 0;
  if (lines[firstContentIndex] === PERSONALITY_TITLE) {
    startIndex = firstContentIndex + 1;
  } else if (HEADING_LIKE.test(lines[firstContentIndex] ?? '') && (lines[firstContentIndex] ?? '').startsWith('# ')) {
    return markdownError(`markdown: unexpected heading "${lines[firstContentIndex]}"`);
  }

  const sections = new Map<PersonaPersonalityField, string[]>();
  let currentField: PersonaPersonalityField | null = null;

  for (let index = startIndex; index < lines.length; index += 1) {
    const line = lines[index] ?? '';

    if (line.startsWith('## ')) {
      const label = line.slice(3);
      const field = LABEL_TO_FIELD.get(label);
      if (field === undefined) return markdownError(`markdown: unknown section "${label}"`);
      if (sections.has(field)) return markdownError(`markdown: duplicate section "${label}"`);
      sections.set(field, []);
      currentField = field;
      continue;
    }

    if (HEADING_LIKE.test(line)) {
      if (currentField === null) {
        if (line.startsWith('# ')) return markdownError(`markdown: unexpected heading "${line}"`);
        return markdownError('markdown: content before the first section');
      }
      return markdownError(`markdown: heading-like line in section "${FIELD_LABELS[currentField]}"`);
    }

    if (currentField === null) {
      if (line.trim() === '') continue;
      return markdownError('markdown: content before the first section');
    }

    sections.get(currentField)?.push(line);
  }

  const bible: Record<string, unknown> = { version: PERSONA_PERSONALITY_VERSION };
  for (const field of PERSONA_PERSONALITY_FIELD_ORDER) {
    const sectionLines = sections.get(field);
    if (sectionLines === undefined) continue;
    const label = FIELD_LABELS[field];
    if (TEXT_FIELDS.has(field)) {
      const value = sectionLines.map(unescapeTextLine).join('\n').trim();
      if (value === '') return markdownError(`markdown: empty section "${label}"`);
      bible[field] = value;
    } else if (LIST_FIELDS.has(field) || field === 'learnings') {
      const items: string[] = [];
      for (const line of sectionLines) {
        if (line.trim() === '') continue;
        if (line === '-') return markdownError(`markdown: empty item in section "${label}"`);
        if (!line.startsWith('- ')) {
          return markdownError(`markdown: expected "- " item in section "${label}"`);
        }
        const item = line.slice(2).trim();
        if (item === '') return markdownError(`markdown: empty item in section "${label}"`);
        items.push(item);
      }
      if (items.length === 0) return markdownError(`markdown: empty section "${label}"`);
      if (field === 'learnings') {
        if (items.length > LEARNINGS_MAX_ITEMS) return markdownError(`markdown: each section "Learnings" allows at most ${LEARNINGS_MAX_ITEMS} items`);
        if (new TextEncoder().encode(items.join('\n')).length > LEARNINGS_BYTES) return markdownError(`markdown: section "Learnings" is at most ${LEARNINGS_BYTES} bytes`);
      }
      bible[field] = items;
    }
  }

  if (Object.keys(bible).length === 1) return { ok: true, value: null };

  const parsed = parsePersonaPersonalityValue(bible, 'personality');
  if (!parsed.ok) return markdownError(parsed.error);
  return { ok: true, value: parsed.value };
}

function fieldValuesEqual(
  before: string | string[] | undefined,
  after: string | string[] | undefined,
): boolean {
  if (before === undefined || after === undefined) return before === after;
  if (typeof before === 'string' || typeof after === 'string') return before === after;
  return before.length === after.length && before.every((item, index) => item === after[index]);
}

export function diffPersonaPersonalityFields(
  before: PersonaPersonality | null,
  after: PersonaPersonality | null,
): PersonaPersonalityFieldDiff[] {
  const diffs: PersonaPersonalityFieldDiff[] = [];
  for (const field of PERSONA_PERSONALITY_FIELD_ORDER) {
    const beforeValue = before === null ? undefined : before[field];
    const afterValue = after === null ? undefined : after[field];
    if (fieldValuesEqual(beforeValue, afterValue)) continue;
    diffs.push({
      field,
      before: Array.isArray(beforeValue) ? [...beforeValue] : (beforeValue ?? null),
      after: Array.isArray(afterValue) ? [...afterValue] : (afterValue ?? null),
    });
  }
  return diffs;
}
