#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const skillsDir = join(root, 'skills');
const manifestPath = join(skillsDir, 'manifest.json');
const sharedRegistryPath = join(root, '..', '..', 'shared', 'contracts', 'official-skills.ts');
const check = process.argv.includes('--check');

function normalized(text) {
  return text.replace(/\r\n?/g, '\n');
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function byCodePoint(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function skillFiles(dir) {
  const files = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => byCodePoint(a.name, b.name))) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (entry.isFile()) files.push(full);
    }
  };
  walk(dir);
  return files;
}

function skillDirectoryHash(dir) {
  const hash = createHash('sha256');
  hash.update('post-engineer-skill-v1\0');
  const byRelativePath = new Map();
  for (const full of skillFiles(dir)) {
    byRelativePath.set(relative(dir, full).split(sep).join('/'), full);
  }
  const sorted = [...byRelativePath.entries()].sort(([left], [right]) => byCodePoint(left, right));
  for (const [rel, full] of sorted) {
    const raw = readFileSync(full);
    const bytes = rel === 'SKILL.md' ? Buffer.from(normalized(raw.toString('utf8')), 'utf8') : raw;
    hash.update(rel);
    hash.update('\0');
    hash.update(sha256(bytes));
    hash.update('\n');
  }
  return hash.digest('hex');
}

function skillContentHash(text) {
  const hash = createHash('sha256');
  hash.update('post-engineer-skill-v1\0');
  hash.update('SKILL.md\0');
  hash.update(sha256(Buffer.from(normalized(text), 'utf8')));
  hash.update('\n');
  return hash.digest('hex');
}

function frontmatterValue(text, key) {
  const normalize = normalized(text);
  if (!normalize.startsWith('---\n')) return null;
  const end = normalize.indexOf('\n---', 4);
  if (end === -1) return null;
  const frontmatter = normalize.slice(4, end);
  for (const line of frontmatter.split('\n')) {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith(`${key}:`)) continue;
    const raw = trimmed.slice(key.length + 1).trim();
    const unmatched = raw.length >= 2 && ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")));
    return unmatched ? raw.slice(1, -1) : raw;
  }
  return null;
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const records = [];
let drifted = false;
let unresolved = false;
for (const entry of manifest.skills) {
  const filePath = join(skillsDir, entry.file);
  const skillDir = dirname(filePath);
  const content = normalized(readFileSync(filePath, 'utf8'));
  const hash = skillDirectoryHash(skillDir);
  if (entry.hash !== hash) {
    if (check) {
      console.error(`${entry.file}: manifest hash is stale`);
      drifted = true;
    } else {
      entry.hash = hash;
      drifted = true;
    }
  }
  if (entry.slug !== frontmatterValue(content, 'name')) {
    console.error(`${entry.file}: manifest slug differs from frontmatter name`);
    drifted = true;
    unresolved = true;
  }
  const files = skillFiles(skillDir)
    .map((full) => {
      const path = relative(skillDir, full).split(sep).join('/');
      const bytes = readFileSync(full);
      const text = bytes.toString('utf8');
      if (path !== 'SKILL.md' && !Buffer.from(text, 'utf8').equals(bytes)) {
        throw new Error(`${entry.file}: ${path} is not UTF-8 text and cannot be bundled in the text registry`);
      }
      return { path, content: path === 'SKILL.md' ? normalized(text) : text };
    })
    .sort((left, right) => byCodePoint(left.path, right.path));
  records.push({
    slug: entry.slug,
    name: entry.name,
    description: entry.description,
    version: entry.version,
    file: entry.file,
    hash: entry.hash,
    contentHash: skillContentHash(content),
    markdown: content,
    files,
  });
}
if (drifted && !check) writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

const registry = `export interface OfficialSkillRecord {
  slug: string;
  name: string;
  description: string;
  version: number;
  file: string;
  hash: string;
  contentHash: string;
  markdown: string;
  files: { path: string; content: string }[];
}

export const OFFICIAL_SKILLS: readonly OfficialSkillRecord[] = ${JSON.stringify(records, null, 2)};

export function findOfficialSkill(slug: string): OfficialSkillRecord | undefined {
  return OFFICIAL_SKILLS.find((skill) => skill.slug === slug);
}
`;
let currentRegistry = null;
try {
  currentRegistry = readFileSync(sharedRegistryPath, 'utf8');
} catch {
  currentRegistry = null;
}
if (currentRegistry !== registry) {
  if (check) {
    console.error('shared/contracts/official-skills.ts is stale');
    drifted = true;
  } else {
    mkdirSync(dirname(sharedRegistryPath), { recursive: true });
    writeFileSync(sharedRegistryPath, registry);
    drifted = true;
  }
}
if (unresolved || (check && drifted)) process.exit(1);
console.log(check ? 'official skills are in sync' : 'official skills synced');
