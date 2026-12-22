#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const skillsDir = join(root, 'skills');
const manifestPath = join(skillsDir, 'manifest.json');
const check = process.argv.includes('--check');

function normalized(text) {
  return text.replace(/\r\n?/g, '\n');
}

function contentHash(text) {
  return createHash('sha256').update(normalized(text), 'utf8').digest('hex');
}

function frontmatterValue(text, key) {
  const normalize = normalized(text);
  const end = normalize.indexOf('\n---', 4);
  const frontmatter = normalize.slice(4, end);
  const match = frontmatter.match(new RegExp(`^[ \\t]*${key}:[ \\t]*(.+)$`, 'm'));
  return match === null ? null : (match[1] ?? '').trim();
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
let drifted = false;
for (const entry of manifest.skills) {
  const filePath = join(skillsDir, entry.file);
  const content = readFileSync(filePath, 'utf8');
  const hash = contentHash(content);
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
  }
}
if (drifted && !check) writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
if (check && drifted) process.exit(1);
console.log(check ? 'official skills are in sync' : 'official skills synced');
