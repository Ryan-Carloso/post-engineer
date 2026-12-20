export const SCRIPT_MISMATCH_THRESHOLD = 0.5;

const SRT_INDEX = /^\d+$/;
const SRT_TIMING = /-->/;
const MARKUP = /<[^>]*>|\{[^}]*\}/g;
const MARKS = /\p{M}+/gu;
const NON_WORD = /[^\p{L}\p{N}]+/u;

export function srtToText(srt: string): string {
  const lines = srt.split(/\r?\n/).map((line) => line.trim());
  const words: string[] = [];
  for (const [index, line] of lines.entries()) {
    if (line === '' || SRT_TIMING.test(line)) continue;
    const next = lines.at(index + 1);
    if (SRT_INDEX.test(line) && next !== undefined && SRT_TIMING.test(next)) continue;
    const spoken = line.replace(MARKUP, ' ').replace(/\s+/g, ' ').trim();
    if (spoken !== '') words.push(spoken);
  }
  return words.join(' ');
}

export function normalizedWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(MARKS, '')
    .toLowerCase()
    .split(NON_WORD)
    .filter((word) => word !== '');
}

export interface ScriptMatch {
  similarity: number;
  mismatch: boolean;
}

export function scriptMatch(scriptText: string, spokenText: string): ScriptMatch | null {
  const scriptWords = new Set(normalizedWords(scriptText));
  if (scriptWords.size === 0) return null;
  const spokenWords = new Set(normalizedWords(spokenText));
  let found = 0;
  for (const word of scriptWords) {
    if (spokenWords.has(word)) found += 1;
  }
  const similarity = Math.round((found / scriptWords.size) * 1000) / 1000;
  return { similarity, mismatch: similarity < SCRIPT_MISMATCH_THRESHOLD };
}
