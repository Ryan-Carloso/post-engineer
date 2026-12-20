import type { PromptKind, PromptSource } from '@/lib/contracts/prompts';

export interface PromptListFilter {
  q?: string;
  source?: PromptSource;
  kind?: PromptKind;
  personaId?: string;
}

interface Searchable {
  slug: string;
  title: string;
  source: PromptSource;
  kind?: PromptKind;
}

export function searchTerms(q: string | undefined): string[] {
  if (q === undefined) return [];
  return q.toLowerCase().split(/[^\p{L}\p{N}-]+/u).filter((term) => term.length > 0);
}

export function searchOrClause(term: string): string {
  return ['slug', 'title'].map((column) => `${column}.ilike.%${term}%`).join(',');
}

export function filterPromptSummaries<Prompt extends Searchable>(prompts: Prompt[], filter: PromptListFilter): Prompt[] {
  const terms = searchTerms(filter.q);
  return prompts.filter((prompt) => {
    if (filter.source !== undefined && prompt.source !== filter.source) return false;
    if (filter.kind !== undefined && prompt.kind !== filter.kind) return false;
    const haystack = `${prompt.slug} ${prompt.title}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}
