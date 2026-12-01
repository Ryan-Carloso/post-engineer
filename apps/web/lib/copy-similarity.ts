const SHINGLE_WORDS = 3;
const WORD = /[\p{L}\p{N}]+/gu;
const COMBINING_MARK = /\p{M}/gu;

export interface CopyCandidate {
  id: string;
  title: string | null;
  description: string | null;
}

export interface CopyMatch {
  id: string;
  title: string | null;
  similarity: number;
}

function words(text: string): string[] {
  return text.normalize('NFKD').replace(COMBINING_MARK, '').toLowerCase().match(WORD) ?? [];
}

function shingles(text: string): Set<string> {
  const tokens = words(text);
  if (tokens.length === 0) return new Set();
  if (tokens.length < SHINGLE_WORDS) return new Set([tokens.join(' ')]);
  const result = new Set<string>();
  for (let start = 0; start + SHINGLE_WORDS <= tokens.length; start += 1) {
    result.add(tokens.slice(start, start + SHINGLE_WORDS).join(' '));
  }
  return result;
}

export function copyText(title: string | null, description: string | null): string {
  return [title, description].filter((part): part is string => part !== null).join('\n');
}

export function copySimilarity(left: string, right: string): number {
  const leftShingles = shingles(left);
  const rightShingles = shingles(right);
  if (leftShingles.size === 0 || rightShingles.size === 0) return 0;
  let shared = 0;
  for (const shingle of leftShingles) {
    if (rightShingles.has(shingle)) shared += 1;
  }
  return shared / (leftShingles.size + rightShingles.size - shared);
}

export function findNearDuplicate(
  copy: string,
  candidates: readonly CopyCandidate[],
  minSimilarity: number,
): CopyMatch | null {
  let best: CopyMatch | null = null;
  for (const candidate of candidates) {
    const similarity = copySimilarity(copy, copyText(candidate.title, candidate.description));
    if (similarity < minSimilarity) continue;
    if (best === null || similarity > best.similarity) {
      best = { id: candidate.id, title: candidate.title, similarity };
    }
  }
  return best === null ? null : { ...best, similarity: Math.round(best.similarity * 100) / 100 };
}
