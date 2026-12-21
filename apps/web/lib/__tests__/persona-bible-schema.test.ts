import { describe, expect, it } from 'vitest';
import {
  PERSONA_PERSONALITY_ITEM_MAX_LENGTH,
  PERSONA_PERSONALITY_LIST_FIELDS,
  PERSONA_PERSONALITY_LIST_MAX_ITEMS,
  PERSONA_PERSONALITY_MAX_BYTES,
  PERSONA_PERSONALITY_TEXT_FIELDS,
  PERSONA_PERSONALITY_TEXT_MAX_LENGTH,
  ListPersonaPersonalityVersionsResponseSchema,
  PersonaPersonalitySchema,
  isPersonaPersonalityEmpty,
  parsePersonaPersonalityValue,
} from '@/lib/contracts/persona-personality';

describe('persona bible contract', () => {
  it('accepts a full bible and keeps every field', () => {
    const bible = {
      version: 1,
      summary: 'Ana explains money without jargon.',
      backstory: 'Ten years at a bank.\nLeft to teach.',
      audience: 'People in their 20s with their first salary.',
      tone: 'Warm and direct.',
      notes: 'Films at home.',
      values: ['honesty'],
      catchphrases: ['idle money is sad money'],
      avoid: ['crypto tips'],
      pillars: ['budgeting', 'investing basics'],
      exampleHooks: ['You are losing money every month and do not know it.'],
    };
    expect(parsePersonaPersonalityValue(bible)).toEqual({ ok: true, value: bible });
  });

  it('declares exactly the fields the schema accepts', () => {
    expect(Object.keys(PersonaPersonalitySchema.shape).sort()).toEqual(
      ['version', ...PERSONA_PERSONALITY_TEXT_FIELDS, ...PERSONA_PERSONALITY_LIST_FIELDS, 'learnings'].sort(),
    );
  });

  it.each([
    ['a wrong version', { version: 2 }, 'bible.version'],
    ['an unknown key', { version: 1, mood: 'happy' }, 'bible'],
    ['an empty text', { version: 1, tone: '   ' }, 'bible.tone'],
    ['a text over the limit', { version: 1, notes: 'x'.repeat(PERSONA_PERSONALITY_TEXT_MAX_LENGTH + 1) }, 'bible.notes'],
    ['a control character in a text', { version: 1, tone: 'a\u0007b' }, 'bible.tone'],
    ['an empty list', { version: 1, pillars: [] }, 'bible.pillars'],
    ['too many items', { version: 1, pillars: Array.from({ length: PERSONA_PERSONALITY_LIST_MAX_ITEMS + 1 }, (_, i) => `p${i}`) }, 'bible.pillars'],
    ['an item over the limit', { version: 1, avoid: ['x'.repeat(PERSONA_PERSONALITY_ITEM_MAX_LENGTH + 1)] }, 'bible.avoid.0'],
    ['a line break in an item', { version: 1, avoid: ['a\nb'] }, 'bible.avoid.0'],
    ['a non-object', 'text', 'bible'],
  ])('rejects %s and names the path', (_label, value, path) => {
    const parsed = parsePersonaPersonalityValue(value);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error.startsWith(`${path}:`)).toBe(true);
  });

  it('rejects a bible over the byte limit before it validates fields', () => {
    const many = Object.fromEntries(PERSONA_PERSONALITY_TEXT_FIELDS.map((name) => [name, 'é'.repeat(PERSONA_PERSONALITY_TEXT_MAX_LENGTH)]));
    const parsed = parsePersonaPersonalityValue({ version: 1, ...many });
    expect(parsed).toEqual({ ok: false, error: `bible: at most ${PERSONA_PERSONALITY_MAX_BYTES} bytes` });
  });

  it('parses a saved-version history page and refuses a version without its markdown', () => {
    const page = {
      success: true,
      versions: [
        {
          version: 2,
          author: 'agent',
          reason: 'test',
          evidencePostIds: ['post-1'],
          restoredFrom: null,
          createdAt: '2026-12-11T00:00:00Z',
          markdown: '# Personality\n\n## Tone\n\nwarm\n',
        },
      ],
      nextBefore: 2,
    };
    expect(ListPersonaPersonalityVersionsResponseSchema.parse(page)).toEqual(page);
    const broken = { ...page, versions: [{ ...page.versions[0], markdown: null }] };
    expect(ListPersonaPersonalityVersionsResponseSchema.safeParse(broken).success).toBe(false);
  });

  it('treats a version-only bible as empty', () => {
    expect(isPersonaPersonalityEmpty({ version: 1 })).toBe(true);
    expect(isPersonaPersonalityEmpty({ version: 1, tone: 'calm' })).toBe(false);
  });
});
