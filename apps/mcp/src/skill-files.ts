import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { PROMPT_REF_SLUG_PATTERN, buildPromptRef } from './contracts/prompt-ref.js';

const SKILL_FILE_MAX_BYTES = 32 * 1024;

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

function skillContentHash(text: string): string {
  return createHash('sha256').update(normalizeSkillText(text), 'utf8').digest('hex');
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
  const match = frontmatter.match(new RegExp(`^[ \\t]*${key}:[ \\t]*(.+)$`, 'm'));
  return match === null ? null : (match[1] ?? '').trim().replace(/^["']|["']$/g, '');
}

function validSlug(value: string): string | null {
  const candidate = value.trim().toLowerCase();
  return PROMPT_REF_SLUG_PATTERN.test(candidate) ? candidate : null;
}

function trimHyphens(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === '-') start += 1;
  while (end > start && value[end - 1] === '-') end -= 1;
  return value.slice(start, end);
}

function slugFromMarkdown(frontmatter: string, fallback: string): string {
  const named = frontmatterValue(frontmatter, 'name');
  const fromName = named === null ? null : validSlug(named);
  if (fromName !== null) return fromName;
  const compact = trimHyphens(fallback.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-'));
  const fromFallback = validSlug(trimHyphens(compact.slice(0, 64)));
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
  return parseSkillMarkdown(bytes.toString('utf8'), basename(dirname(filePath)));
}
