import { describe, expect, it } from 'vitest';
import {
  PERSONA_BIBLE_FIELD_LAYERS,
  PERSONA_BIBLE_FIELDS_BY_TEST_VARIABLE,
  PERSONA_BIBLE_LIST_FIELDS,
  PERSONA_BIBLE_TEXT_FIELDS,
  PersonaBibleChangesSchema,
  ProposePersonaBibleBodySchema,
  applyBibleChanges,
  bibleChangesLayer,
  changedBibleFields,
  proposalAutoApplies,
  proposalBoundsError,
  type PersonaBible,
} from '@/lib/contracts/persona-bible';

const BIBLE: PersonaBible = {
  version: 1,
  summary: 'Ana teaches money without jargon',
  tone: 'calm',
  catchphrases: ['bora', 'sem drama'],
  pillars: ['budget', 'debt', 'saving'],
};

describe('bible layers', () => {
  it('gives every bible field exactly one layer, identity fields in core', () => {
    expect(Object.keys(PERSONA_BIBLE_FIELD_LAYERS).sort()).toEqual([...PERSONA_BIBLE_TEXT_FIELDS, ...PERSONA_BIBLE_LIST_FIELDS].sort());
    for (const field of ['summary', 'backstory', 'audience', 'values', 'avoid'] as const) expect(PERSONA_BIBLE_FIELD_LAYERS[field]).toBe('core');
    for (const field of ['tone', 'notes', 'catchphrases', 'pillars', 'exampleHooks'] as const) expect(PERSONA_BIBLE_FIELD_LAYERS[field]).toBe('style');
  });

  it('derives core when any changed field is core, style otherwise', () => {
    expect(bibleChangesLayer({ tone: 'warm' })).toBe('style');
    expect(bibleChangesLayer({ tone: 'warm', avoid: ['politics'] })).toBe('core');
    expect(changedBibleFields({ pillars: null, tone: 'warm' })).toEqual(['tone', 'pillars']);
  });
});

describe('proposalAutoApplies', () => {
  it('maps each test variable to the style list fields it may back', () => {
    expect(PERSONA_BIBLE_FIELDS_BY_TEST_VARIABLE).toEqual({ hook: ['exampleHooks', 'catchphrases'], title: ['exampleHooks', 'pillars'], thumbnail: [] });
    for (const fields of Object.values(PERSONA_BIBLE_FIELDS_BY_TEST_VARIABLE)) {
      for (const field of fields) expect(PERSONA_BIBLE_FIELD_LAYERS[field]).toBe('style');
    }
  });

  it('auto-applies only list values of fields the test variable backs', () => {
    expect(proposalAutoApplies('hook', { exampleHooks: ['why?'], catchphrases: ['bora'] })).toBe(true);
    expect(proposalAutoApplies('title', { pillars: ['taxes'] })).toBe(true);
    expect(proposalAutoApplies('hook', { pillars: ['taxes'] })).toBe(false);
    expect(proposalAutoApplies('hook', { exampleHooks: ['why?'], tone: 'warm' })).toBe(false);
    expect(proposalAutoApplies('hook', { exampleHooks: null })).toBe(false);
    expect(proposalAutoApplies('title', { notes: 'short titles' })).toBe(false);
    expect(proposalAutoApplies('thumbnail', { exampleHooks: ['why?'] })).toBe(false);
  });
});

describe('PersonaBibleChangesSchema', () => {
  it('takes one or two known fields with bible values or null', () => {
    expect(PersonaBibleChangesSchema.safeParse({ tone: 'warm' }).success).toBe(true);
    expect(PersonaBibleChangesSchema.safeParse({ tone: null, notes: 'x' }).success).toBe(true);
  });

  it('refuses no field, three fields, the version, an unknown field and a bad value', () => {
    expect(PersonaBibleChangesSchema.safeParse({}).success).toBe(false);
    expect(PersonaBibleChangesSchema.safeParse({ tone: 'a', notes: 'b', pillars: ['c'] }).success).toBe(false);
    expect(PersonaBibleChangesSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(PersonaBibleChangesSchema.safeParse({ mood: 'x' }).success).toBe(false);
    expect(PersonaBibleChangesSchema.safeParse({ catchphrases: [] }).success).toBe(false);
    expect(PersonaBibleChangesSchema.safeParse({ tone: 'line\u0000' }).success).toBe(false);
  });

  it('needs a UUID test id in the propose body', () => {
    expect(ProposePersonaBibleBodySchema.safeParse({ personaId: 'p', experimentId: 'x', changes: { tone: 'warm' } }).success).toBe(false);
    expect(
      ProposePersonaBibleBodySchema.safeParse({ personaId: 'p', experimentId: '33333333-3333-4333-8333-333333333333', changes: { tone: 'warm' } }).success,
    ).toBe(true);
  });
});

describe('applyBibleChanges', () => {
  it('replaces the named fields, removes the nulled ones and keeps the rest', () => {
    expect(applyBibleChanges(BIBLE, { tone: 'warm', pillars: null })).toEqual({
      version: 1,
      summary: 'Ana teaches money without jargon',
      tone: 'warm',
      catchphrases: ['bora', 'sem drama'],
    });
  });

  it('starts a new bible when the persona has none', () => {
    expect(applyBibleChanges(null, { tone: 'warm' })).toEqual({ version: 1, tone: 'warm' });
  });
});

describe('proposalBoundsError', () => {
  it('lets a text field change freely and a list change a few items', () => {
    expect(proposalBoundsError(BIBLE, { tone: 'loud and fast' })).toBeNull();
    expect(proposalBoundsError(BIBLE, { pillars: ['budget', 'debt', 'investing', 'taxes'] })).toBeNull();
  });

  it('refuses a list change that adds or removes more than three items', () => {
    expect(proposalBoundsError(BIBLE, { pillars: ['a', 'b'] })).toContain('at most 3 items');
    expect(proposalBoundsError(BIBLE, { pillars: null, tone: 'x' })).toBeNull();
    expect(proposalBoundsError({ ...BIBLE, pillars: ['a', 'b', 'c', 'd'] }, { pillars: null })).toContain('at most 3 items');
  });

  it('adds at most one catchphrase and keeps a short catchphrase list', () => {
    expect(proposalBoundsError(BIBLE, { catchphrases: ['bora', 'sem drama', 'partiu'] })).toBeNull();
    expect(proposalBoundsError(BIBLE, { catchphrases: ['bora', 'sem drama', 'partiu', 'fechou'] })).toContain('at most 1 catchphrase');
    const crowded: PersonaBible = { ...BIBLE, catchphrases: ['a', 'b', 'c', 'd', 'e', 'f'] };
    expect(proposalBoundsError(crowded, { catchphrases: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] })).toContain('keeps at most 6 catchphrases');
    expect(proposalBoundsError(crowded, { catchphrases: ['a', 'b', 'c', 'd', 'e'] })).toBeNull();
  });

  it('compares items without case', () => {
    expect(proposalBoundsError(BIBLE, { catchphrases: ['BORA', 'Sem Drama'] })).toBeNull();
  });
});
