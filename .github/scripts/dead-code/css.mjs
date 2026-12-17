#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CSS_FILE = 'apps/web/app/globals.css';

const TEXT_FILE = /\.(ts|tsx|mts|mjs|cjs|js|jsx|md|mdx|json|txt|html|css|yml|yaml|toml|xml|svg)$/;
const SIMPLE_SELECTOR = /^\.([A-Za-z_][\w-]*)(?:::?[\w-]+)*$/;
const UTILITY = /@utility\s+([A-Za-z_][\w-]*)/g;
const KEYFRAMES = /@keyframes\s+([A-Za-z_][\w-]*)/g;
const APPLY = /@apply\s+([^;]+);/g;
const ANIMATION = /animation(?:-name)?\s*:\s*([^;]+);/g;

function preludes(css) {
  const found = [];
  let start = 0;
  for (let index = 0; index < css.length; index += 1) {
    const char = css[index];
    if (char === '{') {
      found.push(css.slice(start, index).trim());
      start = index + 1;
    } else if (char === '}' || char === ';') {
      start = index + 1;
    }
  }
  return found;
}

function names(css, pattern) {
  return [...css.matchAll(pattern)].map((match) => match[1]).sort();
}

export function definedClasses(css) {
  const classes = new Set();
  for (const prelude of preludes(css)) {
    for (const part of prelude.split(',')) {
      const match = SIMPLE_SELECTOR.exec(part.trim());
      if (match !== null) classes.add(match[1]);
    }
  }
  return [...classes].sort();
}

export function definedUtilities(css) {
  return names(css, UTILITY);
}

export function definedKeyframes(css) {
  return names(css, KEYFRAMES);
}

export function findDeadCss(css, others) {
  const external = Object.values(others).join('\n');
  const applied = names(css, APPLY).join(' ');
  const inUse = (name) => external.includes(name) || applied.includes(name);
  const animations = [...names(css, ANIMATION), external].join(' ');
  const findings = [];
  for (const name of definedClasses(css)) if (!inUse(name)) findings.push({ name, kind: 'class' });
  for (const name of definedUtilities(css)) if (!inUse(name)) findings.push({ name, kind: 'utility' });
  for (const name of definedKeyframes(css)) if (!animations.includes(name)) findings.push({ name, kind: 'keyframes' });
  return findings;
}

export function describeFinding(finding) {
  if (finding.kind === 'class') return `${CSS_FILE}: .${finding.name} is defined but never used - delete the rule`;
  if (finding.kind === 'utility') return `${CSS_FILE}: @utility ${finding.name} is never used - delete it`;
  return `${CSS_FILE}: @keyframes ${finding.name} is never referenced by an animation - delete it`;
}

function trackedFiles(root) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
}

export function run(root) {
  const css = readFileSync(path.join(root, CSS_FILE), 'utf8');
  const others = Object.fromEntries(
    trackedFiles(root)
      .filter((file) => file !== CSS_FILE && TEXT_FILE.test(file))
      .map((file) => [file, readFileSync(path.join(root, file), 'utf8')]),
  );
  return findDeadCss(css, others);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const findings = run(root);
  for (const finding of findings) console.error(describeFinding(finding));
  if (findings.length > 0) {
    console.error(`\n${findings.length} dead CSS definition(s) in ${CSS_FILE}.`);
    process.exit(1);
  }
  console.log('css: every custom class, utility and keyframes block is used.');
}
