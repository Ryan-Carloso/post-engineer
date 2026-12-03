import { describe, expect, it } from 'vitest';
import { promptSlugCandidate, promptSlugFromTitle, USER_PROMPT_LIMITS, USER_PROMPT_SLUG_PATTERN } from '@/lib/contracts/prompts';

describe('promptSlugFromTitle', () => {
  it('turns a title into a lowercase hyphenated slug', () => {
    expect(promptSlugFromTitle('Meu Prompt de Hoje')).toBe('meu-prompt-de-hoje');
  });

  it('strips accents and punctuation', () => {
    expect(promptSlugFromTitle('São Paulo 2026!')).toBe('sao-paulo-2026');
  });

  it('collapses separators and trims hyphens', () => {
    expect(promptSlugFromTitle('  A -- B__C  ')).toBe('a-b-c');
  });

  it('caps the slug at the contract length', () => {
    const slug = promptSlugFromTitle('a'.repeat(120));
    expect(slug).not.toBeNull();
    expect(slug?.length).toBe(USER_PROMPT_LIMITS.slug);
    expect(USER_PROMPT_SLUG_PATTERN.test(slug!)).toBe(true);
  });

  it('returns null when the title carries no letter or digit', () => {
    expect(promptSlugFromTitle('!!! ---')).toBeNull();
  });
});

describe('promptSlugCandidate', () => {
  it('keeps the base for the first attempt', () => {
    expect(promptSlugCandidate('meu-prompt', 1)).toBe('meu-prompt');
  });

  it('numbers later attempts', () => {
    expect(promptSlugCandidate('meu-prompt', 2)).toBe('meu-prompt-2');
    expect(promptSlugCandidate('meu-prompt', 3)).toBe('meu-prompt-3');
  });

  it('stays within the slug limit when the base is long', () => {
    const candidate = promptSlugCandidate('a'.repeat(64), 2);
    expect(candidate.length).toBeLessThanOrEqual(USER_PROMPT_LIMITS.slug);
    expect(candidate.endsWith('-2')).toBe(true);
    expect(USER_PROMPT_SLUG_PATTERN.test(candidate)).toBe(true);
  });
});
