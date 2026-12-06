import { describe, expect, it } from 'vitest';
import { PERSONA_BIBLE_LIST_FIELDS, PERSONA_BIBLE_TEXT_FIELDS } from '@/lib/contracts/persona-bible';
import { PERSONA_BIBLE_FIELD_ORDER, bibleToDraft, draftToBible, isListField } from '@/lib/persona-bible-form';

describe('persona bible form', () => {
  it('lays out every bible field exactly once', () => {
    expect([...PERSONA_BIBLE_FIELD_ORDER].sort()).toEqual([...PERSONA_BIBLE_TEXT_FIELDS, ...PERSONA_BIBLE_LIST_FIELDS].sort());
    expect(PERSONA_BIBLE_FIELD_ORDER.filter(isListField)).toEqual(['values', 'catchphrases', 'avoid', 'pillars', 'exampleHooks']);
  });

  it('turns null into an empty draft and an empty draft back into null', () => {
    const draft = bibleToDraft(null);
    expect(Object.values(draft).every((value) => value === '')).toBe(true);
    expect(draftToBible(draft)).toBeNull();
  });

  it('round-trips a bible through the draft', () => {
    const bible = { version: 1 as const, summary: 'Ana', backstory: 'Line 1\nLine 2', pillars: ['money', 'habits'] };
    expect(draftToBible(bibleToDraft(bible))).toEqual(bible);
  });

  it('trims text, splits lists on lines and drops blank items', () => {
    const draft = { ...bibleToDraft(null), tone: '  calm  ', avoid: ' a \n\n b \n' };
    expect(draftToBible(draft)).toEqual({ version: 1, tone: 'calm', avoid: ['a', 'b'] });
  });
});
