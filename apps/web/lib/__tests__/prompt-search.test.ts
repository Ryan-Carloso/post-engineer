import { describe, expect, it } from 'vitest';
import { filterPromptSummaries, searchOrClause, searchTerms } from '@/lib/prompt-search';

const PROMPTS = [
  { slug: 'daily-news', title: 'Daily News', source: 'own' as const, kind: 'script' as const },
  { slug: 'my-report', title: 'Weekly Report', source: 'own' as const, kind: 'video' as const },
  { slug: 'shared-report', title: 'Report', source: 'community' as const, kind: 'general' as const },
];

describe('filterPromptSummaries', () => {
  it('returns every prompt when there is no filter', () => {
    expect(filterPromptSummaries(PROMPTS, {})).toEqual(PROMPTS);
    expect(filterPromptSummaries(PROMPTS, { q: '   ' })).toEqual(PROMPTS);
  });

  it('requires every search word to appear in the slug or title, ignoring case', () => {
    expect(filterPromptSummaries(PROMPTS, { q: 'weekly report' }).map((prompt) => prompt.slug)).toEqual(['my-report']);
    expect(filterPromptSummaries(PROMPTS, { q: 'daily news' }).map((prompt) => prompt.slug)).toEqual(['daily-news']);
    expect(filterPromptSummaries(PROMPTS, { q: 'nothing-like-this' })).toEqual([]);
  });

  it('keeps only the requested source', () => {
    expect(filterPromptSummaries(PROMPTS, { source: 'community' }).map((prompt) => prompt.slug)).toEqual(['shared-report']);
  });

  it('keeps only the requested kind', () => {
    expect(filterPromptSummaries(PROMPTS, { kind: 'video' }).map((prompt) => prompt.slug)).toEqual(['my-report']);
    expect(filterPromptSummaries(PROMPTS, { kind: 'image' })).toEqual([]);
    expect(filterPromptSummaries(PROMPTS, { q: 'report', kind: 'general' }).map((prompt) => prompt.slug)).toEqual([
      'shared-report',
    ]);
  });

  it('combines the source with the search words', () => {
    expect(filterPromptSummaries(PROMPTS, { q: 'report', source: 'own' }).map((prompt) => prompt.slug)).toEqual(['my-report']);
    expect(filterPromptSummaries(PROMPTS, { q: 'news', source: 'community' })).toEqual([]);
  });

  it('splits the search text on anything that is not a letter, digit or hyphen, so database filters need no escaping', () => {
    expect(searchTerms('Weekly,report (v2) 50%_off')).toEqual(['weekly', 'report', 'v2', '50', 'off']);
    expect(searchTerms('café-news')).toEqual(['café-news']);
    expect(searchTerms(undefined)).toEqual([]);
  });

  it('builds one case-insensitive match over the slug and title', () => {
    expect(searchOrClause('news')).toBe('slug.ilike.%news%,title.ilike.%news%');
  });
});
