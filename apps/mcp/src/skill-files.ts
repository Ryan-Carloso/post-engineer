import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { PROMPT_REF_SLUG_PATTERN, buildPromptRef } from './contracts/prompt-ref.js';

const SKILL_FILE_MAX_BYTES = 32 * 1024;
const SKILL_DIR_MAX_FILES = 200;
const SKILL_DIR_MAX_BYTES = 2 * 1024 * 1024;

export interface SkillFileInfo {
  slug: string;
  description: string;
  markdown: string;
  hash: string;
  promptRef: string;
}

function normalizeSkillText(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

function sha256(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function byCodePoint(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function listSkillFiles(dir: string): string[] {
  const files: string[] = [];
  let totalBytes = 0;
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => byCodePoint(a.name, b.name))) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      files.push(full);
      totalBytes += statSync(full).size;
      if (files.length > SKILL_DIR_MAX_FILES) {
        throw new Error(`skill directory has more than ${SKILL_DIR_MAX_FILES} files`);
      }
      if (totalBytes > SKILL_DIR_MAX_BYTES) {
        throw new Error(`skill directory is larger than ${SKILL_DIR_MAX_BYTES} bytes`);
      }
    }
  };
  walk(dir);
  return files;
}

function skillDirectoryHash(dir: string, skillFile = join(dir, 'SKILL.md')): string {
  const hash = createHash('sha256');
  hash.update('post-engineer-skill-v1\0');
  const byRelativePath = new Map<string, string>();
  for (const full of [...listSkillFiles(dir), skillFile]) {
    byRelativePath.set(relative(dir, full).split(sep).join('/'), full);
  }
  const sorted = [...byRelativePath.entries()].sort(([left], [right]) => byCodePoint(left, right));
  for (const [rel, full] of sorted) {
    const raw = readFileSync(full);
    const bytes = rel === 'SKILL.md' ? Buffer.from(normalizeSkillText(raw.toString('utf8')), 'utf8') : raw;
    hash.update(rel);
    hash.update('\0');
    hash.update(sha256(bytes));
    hash.update('\n');
  }
  return hash.digest('hex');
}

function skillContentHash(text: string): string {
  const hash = createHash('sha256');
  hash.update('post-engineer-skill-v1\0');
  hash.update('SKILL.md\0');
  hash.update(sha256(Buffer.from(normalizeSkillText(text), 'utf8')));
  hash.update('\n');
  return hash.digest('hex');
}

function splitFrontmatter(text: string): { frontmatter: string; body: string } {
  const normalized = normalizeSkillText(text);
  if (!normalized.startsWith('---\n')) return { frontmatter: '', body: normalized };
  const end = normalized.indexOf('\n---', 4);
  if (end === -1) return { frontmatter: '', body: normalized };
  const after = normalized.indexOf('\n', end + 4);
  return {
    frontmatter: normalized.slice(4, end),
    body: after === -1 ? '' : normalized.slice(after + 1).replace(/^\n+/, '').trimEnd(),
  };
}

function frontmatterValue(frontmatter: string, key: string): string | null {
  for (const line of frontmatter.split('\n')) {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith(`${key}:`)) continue;
    const raw = trimmed.slice(key.length + 1).trim();
    const unmatched = raw.length >= 2 && ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")));
    return unmatched ? raw.slice(1, -1) : raw;
  }
  return null;
}

function validSlug(value: string): string | null {
  const candidate = value.trim().toLowerCase();
  return candidate.length <= 64 && PROMPT_REF_SLUG_PATTERN.test(candidate) ? candidate : null;
}

function slugFromMarkdown(frontmatter: string, fallback: string): string {
  const named = frontmatterValue(frontmatter, 'name');
  if (named !== null) {
    const fromName = validSlug(named);
    if (fromName === null) {
      throw new Error('SKILL.md frontmatter name must be a lowercase slug (letters, digits and single hyphens, up to 64 characters).');
    }
    return fromName;
  }
  const chars: string[] = [];
  let lastWasHyphen = true;
  for (const char of fallback.trim().toLowerCase()) {
    const isAlphanumeric = (char >= 'a' && char <= 'z') || (char >= '0' && char <= '9');
    if (isAlphanumeric) {
      chars.push(char);
      lastWasHyphen = false;
    } else if (!lastWasHyphen) {
      chars.push('-');
      lastWasHyphen = true;
    }
  }
  let fallbackSlug = chars.join('');
  while (fallbackSlug.endsWith('-')) fallbackSlug = fallbackSlug.slice(0, -1);
  fallbackSlug = fallbackSlug.slice(0, 64);
  while (fallbackSlug.endsWith('-')) fallbackSlug = fallbackSlug.slice(0, -1);
  const fromFallback = validSlug(fallbackSlug);
  if (fromFallback === null) throw new Error('a SKILL.md needs a valid name in its frontmatter or a valid parent directory slug.');
  return fromFallback;
}

export function parseSkillMarkdown(text: string, fallbackSlug: string): SkillFileInfo {
  const normalized = normalizeSkillText(text);
  const frontmatter = splitFrontmatter(normalized).frontmatter;
  const slug = slugFromMarkdown(frontmatter, fallbackSlug);
  const hash = skillContentHash(normalized);
  return {
    slug,
    description: frontmatterValue(frontmatter, 'description') ?? slug,
    markdown: normalized,
    hash,
    promptRef: buildPromptRef('local', slug, hash),
  };
}

export function readLocalSkillFile(filePath: string): SkillFileInfo {
  const info = statSync(filePath);
  if (!info.isFile()) throw new Error('skillPath must point to a regular file');
  if (info.size > SKILL_FILE_MAX_BYTES) {
    throw new Error(`skill file is larger than ${SKILL_FILE_MAX_BYTES} bytes`);
  }
  const bytes = readFileSync(filePath);
  if (bytes.length > SKILL_FILE_MAX_BYTES) {
    throw new Error(`skill file is larger than ${SKILL_FILE_MAX_BYTES} bytes`);
  }
  const text = bytes.toString('utf8');
  const dir = dirname(filePath);
  const parsed = parseSkillMarkdown(text, basename(dir));
  const hash = skillDirectoryHash(dir, filePath);
  return { ...parsed, hash, promptRef: buildPromptRef('local', parsed.slug, hash) };
}
