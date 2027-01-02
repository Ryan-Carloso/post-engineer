import { describe, expect, it } from 'vitest';
import {
  PERSONA_BIBLE_ITEM_MAX_LENGTH,
  PERSONA_BIBLE_LIST_FIELDS,
  PERSONA_BIBLE_LIST_MAX_ITEMS,
  PERSONA_BIBLE_MAX_BYTES,
  PERSONA_BIBLE_TEXT_FIELDS,
  PERSONA_BIBLE_TEXT_MAX_LENGTH,
  ListPersonaBibleVersionsResponseSchema,
  PersonaBibleSchema,
  isPersonaBibleEmpty,
  parsePersonaBibleValue,
} from '@/lib/contracts/persona-bible';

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
    expect(parsePersonaBibleValue(bible)).toEqual({ ok: true, value: bible });
  });

  it('declares exactly the fields the schema accepts', () => {
    expect(Object.keys(PersonaBibleSchema.shape).sort()).toEqual(
      ['version', ...PERSONA_BIBLE_TEXT_FIELDS, ...PERSONA_BIBLE_LIST_FIELDS].sort(),
    );
  });

  it.each([
    ['a wrong version', { version: 2 }, 'bible.version'],
    ['an unknown key', { version: 1, mood: 'happy' }, 'bible'],
    ['an empty text', { version: 1, tone: '   ' }, 'bible.tone'],
    ['a text over the limit', { version: 1, notes: 'x'.repeat(PERSONA_BIBLE_TEXT_MAX_LENGTH + 1) }, 'bible.notes'],
    ['a control character in a text', { version: 1, tone: 'a\u0007b' }, 'bible.tone'],
    ['an empty list', { version: 1, pillars: [] }, 'bible.pillars'],
    ['too many items', { version: 1, pillars: Array.from({ length: PERSONA_BIBLE_LIST_MAX_ITEMS + 1 }, (_, i) => `p${i}`) }, 'bible.pillars'],
    ['an item over the limit', { version: 1, avoid: ['x'.repeat(PERSONA_BIBLE_ITEM_MAX_LENGTH + 1)] }, 'bible.avoid.0'],
    ['a line break in an item', { version: 1, avoid: ['a\nb'] }, 'bible.avoid.0'],
    ['a non-object', 'text', 'bible'],
  ])('rejects %s and names the path', (_label, value, path) => {
    const parsed = parsePersonaBibleValue(value);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error.startsWith(`${path}:`)).toBe(true);
  });

  it('rejects a bible over the byte limit before it validates fields', () => {
    const many = Object.fromEntries(PERSONA_BIBLE_TEXT_FIELDS.map((name) => [name, 'é'.repeat(PERSONA_BIBLE_TEXT_MAX_LENGTH)]));
    const parsed = parsePersonaBibleValue({ version: 1, ...many });
    expect(parsed).toEqual({ ok: false, error: `bible: at most ${PERSONA_BIBLE_MAX_BYTES} bytes` });
  });

  it('parses a saved-version history page and refuses a version without its bible', () => {
    const page = {
      success: true,
      versions: [
        {
          version: 2,
          author: 'agent',
          origin: 'proposal_auto',
          proposalId: '44444444-4444-4444-8444-444444444444',
          reason: 'test',
          evidencePostIds: ['post-1'],
          restoredFrom: null,
          createdAt: '2026-12-11T00:00:00Z',
          bible: { version: 1, tone: 'warm' },
        },
      ],
      nextBefore: 2,
    };
    expect(ListPersonaBibleVersionsResponseSchema.parse(page)).toEqual(page);
    const broken = { ...page, versions: [{ ...page.versions[0], bible: null }] };
    expect(ListPersonaBibleVersionsResponseSchema.safeParse(broken).success).toBe(false);
    const badOrigin = { ...page, versions: [{ ...page.versions[0], origin: 'approved' }] };
    expect(ListPersonaBibleVersionsResponseSchema.safeParse(badOrigin).success).toBe(false);
  });

  it('treats a version-only bible as empty', () => {
    expect(isPersonaBibleEmpty({ version: 1 })).toBe(true);
    expect(isPersonaBibleEmpty({ version: 1, tone: 'calm' })).toBe(false);
  });
});
