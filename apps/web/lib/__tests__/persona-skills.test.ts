import { describe, expect, it } from 'vitest';
import {
  PERSONA_SKILL_MARKDOWN_MAX_BYTES,
  PersonaSkillSlugSchema,
  parsePersonaSkillMarkdown,
  renderPersonaSkillMarkdown,
} from '@/lib/contracts/persona-skills';

const SKILL = { name: 'Product review', description: 'Use when reviewing a product', body: 'Mention three concrete facts.\n\nKeep it short.' };

describe('persona skill markdown', () => {
  it('renders and parses a skill file round-trip', () => {
    const markdown = renderPersonaSkillMarkdown(SKILL);
    expect(markdown).toBe('# Product review\n\nUse when reviewing a product\n\n---\n\nMention three concrete facts.\n\nKeep it short.\n');
    expect(parsePersonaSkillMarkdown(markdown)).toEqual({ ok: true, value: SKILL });
  });

  it('parses CRLF input and ignores blank lines around the header', () => {
    expect(parsePersonaSkillMarkdown('\r\n# Name\r\n\r\nDescription\r\n\r\n---\r\n\r\nBody\r\n')).toEqual({
      ok: true,
      value: { name: 'Name', description: 'Description', body: 'Body' },
    });
  });

  it.each([
    ['missing title', 'Name\n\n---\n\nBody\n', 'first line must be "# <name>"'],
    ['missing separator', '# Name\n\nDescription\n\nBody\n', 'missing the "---" line'],
    ['heading in header', '# Name\n\n## Other\n\n---\n\nBody\n', 'headings are not allowed'],
    ['empty name', '# \n\nDescription\n\n---\n\nBody\n', 'name:'],
    ['empty description', '# Name\n\n---\n\nBody\n', 'description:'],
    ['empty body', '# Name\n\nDescription\n\n---\n\n', 'body:'],
  ])('rejects %s', (_label, markdown, message) => {
    const parsed = parsePersonaSkillMarkdown(markdown);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain(message);
  });

  it('rejects a file over the 32 KB cap instead of truncating it', () => {
    const markdown = renderPersonaSkillMarkdown({ ...SKILL, body: 'x'.repeat(PERSONA_SKILL_MARKDOWN_MAX_BYTES) });
    const parsed = parsePersonaSkillMarkdown(markdown);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('at most 32768 bytes');
  });

  it('validates slugs', () => {
    expect(PersonaSkillSlugSchema.safeParse('product-review').success).toBe(true);
    expect(PersonaSkillSlugSchema.safeParse('Product_Review').success).toBe(false);
    expect(PersonaSkillSlugSchema.safeParse('-leading').success).toBe(false);
  });
});
