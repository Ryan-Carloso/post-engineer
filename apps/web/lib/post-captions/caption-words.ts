export const SCRIPT_MISMATCH_THRESHOLD = 0.5;

const SRT_TIMING = '-->';
const MARKUP_CLOSERS: ReadonlyMap<string, string> = new Map([['<', '>'], ['{', '}']]);
const MARKS = /\p{M}+/gu;
const NON_WORD = /[^\p{L}\p{N}]+/u;

function stripMarkup(line: string): string {
  let spoken = '';
  let closer: string | null = null;
  let pending = '';
  for (const char of line) {
    if (closer !== null) {
      if (char === closer) {
        closer = null;
        pending = '';
      } else pending += char;
      continue;
    }
    const opened = MARKUP_CLOSERS.get(char);
    if (opened === undefined) spoken += char;
    else {
      closer = opened;
      spoken += ' ';
    }
  }
  return spoken + pending;
}

function isVttBlockStart(line: string): boolean {
  return /^(NOTE|STYLE|REGION)(\s|$)/.test(line);
}

export function srtToText(srt: string): string {
  const lines = srt.split(/\r?\n/).map((line) => line.trim());
  const words: string[] = [];
  let inVttBlock = false;
  for (const [index, line] of lines.entries()) {
    if (line === '') {
      inVttBlock = false;
      continue;
    }
    if (line.startsWith('WEBVTT')) {
      inVttBlock = true;
      continue;
    }
    if (isVttBlockStart(line)) {
      inVttBlock = true;
      continue;
    }
    if (inVttBlock || line.includes(SRT_TIMING)) continue;
    const next = lines.at(index + 1);
    if (next !== undefined && next.includes(SRT_TIMING)) continue;
    const spoken = stripMarkup(line).replace(/\s+/g, ' ').trim();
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
  if (spokenWords.size === 0) return null;
  let found = 0;
  for (const word of scriptWords) {
    if (spokenWords.has(word)) found += 1;
  }
  const similarity = Math.round((found / scriptWords.size) * 1000) / 1000;
  return { similarity, mismatch: similarity < SCRIPT_MISMATCH_THRESHOLD };
}
