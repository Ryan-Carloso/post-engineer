import { describe, expect, it } from 'vitest';
import type { PersonaPersonality } from '@/lib/contracts/persona-personality';
import {
  PERSONALITY_MARKDOWN_MAX_BYTES,
  PERSONA_PERSONALITY_FIELD_ORDER,
  diffPersonaPersonalityFields,
  parsePersonaPersonalityMarkdown,
  renderPersonaPersonalityMarkdown,
} from '@/lib/contracts/persona-personality-markdown';

const FULL_BIBLE: PersonaPersonality = {
  version: 1,
  summary: 'Ana teaches money without jargon',
  backstory: 'Former bank clerk who quit in 2020',
  audience: 'Brazilian freelancers',
  tone: 'calm and direct',
  values: ['clarity', 'no shame'],
  catchphrases: ['bora', 'sem drama'],
  avoid: ['politics', 'miracle promises'],
  pillars: ['budget', 'debt', 'saving'],
  exampleHooks: ['why does your rent eat your raise?'],
  notes: 'always in pt-BR',
};

describe('renderPersonaPersonalityMarkdown', () => {
  it('renders the title alone for a null bible', () => {
    expect(renderPersonaPersonalityMarkdown(null)).toBe('# Personality\n');
  });

  it('renders the title alone for an empty bible', () => {
    expect(renderPersonaPersonalityMarkdown({ version: 1 })).toBe('# Personality\n');
  });

  it('renders sections in field order with one blank line between blocks and one trailing newline', () => {
    const bible: PersonaPersonality = { version: 1, tone: 'calm', summary: 'hi', values: ['a', 'b'] };
    expect(renderPersonaPersonalityMarkdown(bible)).toBe(
      '# Personality\n\n## Summary\n\nhi\n\n## Tone\n\ncalm\n\n## Values\n\n- a\n- b\n',
    );
  });

  it('pins the fixed field order', () => {
    expect(PERSONA_PERSONALITY_FIELD_ORDER).toEqual([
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
    ]);
  });
});

describe('parsePersonaPersonalityMarkdown', () => {
  it('round-trips a full bible through render and parse', () => {
    const markdown = renderPersonaPersonalityMarkdown(FULL_BIBLE);
    expect(parsePersonaPersonalityMarkdown(markdown)).toEqual({ ok: true, value: FULL_BIBLE });
  });

  it('parses the title alone back to null', () => {
    expect(parsePersonaPersonalityMarkdown('# Personality\n')).toEqual({ ok: true, value: null });
    expect(parsePersonaPersonalityMarkdown(renderPersonaPersonalityMarkdown(null))).toEqual({
      ok: true,
      value: null,
    });
    expect(parsePersonaPersonalityMarkdown(renderPersonaPersonalityMarkdown({ version: 1 }))).toEqual({
      ok: true,
      value: null,
    });
  });

  it('round-trips a text value with an interior blank line', () => {
    const bible: PersonaPersonality = { version: 1, summary: 'first paragraph\n\nsecond paragraph' };
    expect(parsePersonaPersonalityMarkdown(renderPersonaPersonalityMarkdown(bible))).toEqual({
      ok: true,
      value: bible,
    });
  });

  it('preserves bullet-looking lines inside a text section', () => {
    const markdown = '# Personality\n\n## Summary\n\n- not a list\n- still text\n';
    expect(parsePersonaPersonalityMarkdown(markdown)).toEqual({
      ok: true,
      value: { version: 1, summary: '- not a list\n- still text' },
    });
  });

  it('round-trips heading-like lines inside a text field', () => {
    const bible: PersonaPersonality = {
      version: 1,
      summary: 'intro\n## Tone\nmore\n### sneak\n# Personality\n\\## Tone\nend',
      tone: 'calm',
    };
    const markdown = renderPersonaPersonalityMarkdown(bible);
    expect(markdown).toContain('\\## Tone');
    expect(parsePersonaPersonalityMarkdown(markdown)).toEqual({ ok: true, value: bible });
  });

  it('rejects a heading-like line inside a text section', () => {
    const markdown = '# Personality\n\n## Summary\n\nok\n\n### sneak\n';
    expect(parsePersonaPersonalityMarkdown(markdown)).toEqual({
      ok: false,
      error: 'markdown: heading-like line in section "Summary"',
    });
  });

  it('rejects an unknown section heading naming it', () => {
    expect(parsePersonaPersonalityMarkdown('# Personality\n\n## Vibes\n\nx\n')).toEqual({
      ok: false,
      error: 'markdown: unknown section "Vibes"',
    });
  });

  it('rejects a duplicate section heading naming it', () => {
    const markdown = '# Personality\n\n## Tone\n\ncalm\n\n## Tone\n\nwarm\n';
    expect(parsePersonaPersonalityMarkdown(markdown)).toEqual({
      ok: false,
      error: 'markdown: duplicate section "Tone"',
    });
  });

  it('rejects content before the first section heading', () => {
    expect(parsePersonaPersonalityMarkdown('# Personality\n\nhello there\n\n## Tone\n\ncalm\n')).toEqual({
      ok: false,
      error: 'markdown: content before the first section',
    });
    expect(parsePersonaPersonalityMarkdown('hello there\n\n## Tone\n\ncalm\n')).toEqual({
      ok: false,
      error: 'markdown: content before the first section',
    });
  });

  it('rejects a second H1 anywhere', () => {
    expect(parsePersonaPersonalityMarkdown('# Personality\n\n# Personality\n\n## Tone\n\ncalm\n')).toEqual({
      ok: false,
      error: 'markdown: unexpected heading "# Personality"',
    });
    expect(parsePersonaPersonalityMarkdown('# Other title\n\n## Tone\n\ncalm\n')).toEqual({
      ok: false,
      error: 'markdown: unexpected heading "# Other title"',
    });
  });

  it('treats the title as optional on parse', () => {
    expect(parsePersonaPersonalityMarkdown('## Tone\n\ncalm\n')).toEqual({
      ok: true,
      value: { version: 1, tone: 'calm' },
    });
  });

  it('rejects a non-bullet line in a list section naming the section', () => {
    const markdown = '# Personality\n\n## Values\n\n- clarity\nplain line\n';
    expect(parsePersonaPersonalityMarkdown(markdown)).toEqual({
      ok: false,
      error: 'markdown: expected "- " item in section "Values"',
    });
  });

  it('rejects empty bullets in a list section', () => {
    expect(parsePersonaPersonalityMarkdown('# Personality\n\n## Values\n\n-\n')).toEqual({
      ok: false,
      error: 'markdown: empty item in section "Values"',
    });
    expect(parsePersonaPersonalityMarkdown('# Personality\n\n## Values\n\n- \n')).toEqual({
      ok: false,
      error: 'markdown: empty item in section "Values"',
    });
  });

  it('rejects an empty text section instead of dropping it', () => {
    const markdown = '# Personality\n\n## Summary\n\n\n## Tone\n\ncalm\n';
    expect(parsePersonaPersonalityMarkdown(markdown)).toEqual({
      ok: false,
      error: 'markdown: empty section "Summary"',
    });
  });

  it('rejects an empty list section instead of clearing the personality', () => {
    expect(parsePersonaPersonalityMarkdown('# Personality\n\n## Tone\n\n')).toEqual({
      ok: false,
      error: 'markdown: empty section "Tone"',
    });
    expect(parsePersonaPersonalityMarkdown('# Personality\n\n## Values\n\n')).toEqual({
      ok: false,
      error: 'markdown: empty section "Values"',
    });
  });

  it('normalizes CRLF line endings', () => {
    expect(parsePersonaPersonalityMarkdown('# Personality\r\n\r\n## Tone\r\n\r\ncalm\r\n')).toEqual({
      ok: true,
      value: { version: 1, tone: 'calm' },
    });
  });

  it('preserves duplicate list items', () => {
    expect(parsePersonaPersonalityMarkdown('## Catchphrases\n\n- bora\n- bora\n')).toEqual({
      ok: true,
      value: { version: 1, catchphrases: ['bora', 'bora'] },
    });
  });

  it('rejects markdown over the byte cap', () => {
    expect(PERSONALITY_MARKDOWN_MAX_BYTES).toBe(65536);
    const oversized = `# Personality\n\n## Summary\n\n${'a'.repeat(PERSONALITY_MARKDOWN_MAX_BYTES)}`;
    expect(parsePersonaPersonalityMarkdown(oversized)).toEqual({
      ok: false,
      error: 'markdown: at most 65536 bytes',
    });
  });

  it('counts the cap in UTF-8 bytes, not characters', () => {
    const oversized = `## Summary\n\n${'é'.repeat(PERSONALITY_MARKDOWN_MAX_BYTES / 2 + 1)}`;
    expect(parsePersonaPersonalityMarkdown(oversized)).toEqual({
      ok: false,
      error: 'markdown: at most 65536 bytes',
    });
  });

  it('renders and parses the Learnings section with caps', () => {
    const bible: PersonaPersonality = { version: 1, tone: 'calm', learnings: ['[2026-12-20] A/B test x finished: clear.', '[2026-12-21] [pinned] Keep hooks short.'] };
    expect(parsePersonaPersonalityMarkdown(renderPersonaPersonalityMarkdown(bible))).toEqual({ ok: true, value: bible });
    const manyItems = Array.from({ length: 41 }, (_, index) => ['- item', index].join(' ')).join('\n');
    const many = ['# Personality', '', '## Learnings', '', manyItems, ''].join('\n');
    expect(parsePersonaPersonalityMarkdown(many)).toEqual({ ok: false, error: 'markdown: each section "Learnings" allows at most 40 items' });
    const longItems = Array.from({ length: 10 }, () => `- ${'x'.repeat(900)}`).join('\n');
    const long = ['# Personality', '', '## Learnings', '', longItems, ''].join('\n');
    expect(parsePersonaPersonalityMarkdown(long)).toEqual({ ok: false, error: 'markdown: section "Learnings" is at most 8192 bytes' });
  });

  it('propagates bible schema errors unchanged', () => {
    const markdown = `## Summary\n\n${'a'.repeat(2001)}\n`;
    const result = parsePersonaPersonalityMarkdown(markdown);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.startsWith('personality.')).toBe(true);
  });
});


describe('diffPersonaPersonalityFields', () => {
  it('returns no diffs between null and an empty bible', () => {
    expect(diffPersonaPersonalityFields(null, { version: 1 })).toEqual([]);
    expect(diffPersonaPersonalityFields({ version: 1 }, null)).toEqual([]);
    expect(diffPersonaPersonalityFields(null, null)).toEqual([]);
  });

  it('returns only changed fields in field order', () => {
    const before: PersonaPersonality = { version: 1, summary: 'old', tone: 'calm', notes: 'keep' };
    const after: PersonaPersonality = { version: 1, summary: 'new', tone: 'calm', notes: 'changed' };
    expect(diffPersonaPersonalityFields(before, after)).toEqual([
      { field: 'summary', before: 'old', after: 'new' },
      { field: 'notes', before: 'keep', after: 'changed' },
    ]);
  });

  it('treats list order as significant', () => {
    const before: PersonaPersonality = { version: 1, values: ['a', 'b'] };
    const after: PersonaPersonality = { version: 1, values: ['b', 'a'] };
    expect(diffPersonaPersonalityFields(before, after)).toEqual([
      { field: 'values', before: ['a', 'b'], after: ['b', 'a'] },
    ]);
    expect(diffPersonaPersonalityFields(before, { version: 1, values: ['a', 'b'] })).toEqual([]);
  });

  it('uses null for the absent side of an added or removed field', () => {
    expect(diffPersonaPersonalityFields(null, { version: 1, tone: 'calm' })).toEqual([
      { field: 'tone', before: null, after: 'calm' },
    ]);
    expect(diffPersonaPersonalityFields({ version: 1, values: ['a'] }, null)).toEqual([
      { field: 'values', before: ['a'], after: null },
    ]);
  });
});
