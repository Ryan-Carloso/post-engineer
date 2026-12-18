#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CSS_FILE = 'apps/web/app/globals.css';

const TEXT_FILE = /\.(ts|tsx|mts|mjs|cjs|js|jsx|md|mdx|json|txt|html|css|yml|yaml|toml|xml|svg)$/;
const CLASS_TOKEN = /\.(-?[A-Za-z_][\w-]*)/g;
const UTILITY = /@utility\s+([A-Za-z_][\w-]*)/g;
const KEYFRAMES = /@keyframes\s+([A-Za-z_][\w-]*)/g;
const APPLY = /@apply\s+([^;]+);/g;
const ANIMATION = /animation(?:-name)?\s*:\s*([^;]+);/g;
const CONTAINER_AT_RULE = /^@(media|supports|layer|container|theme|scope)\b/;

function blank(text) {
  return text.replace(/[^\n]/g, ' ');
}

function sanitize(css) {
  let out = '';
  let index = 0;
  while (index < css.length) {
    const pair = css.slice(index, index + 2);
    if (pair === '/*') {
      const end = css.indexOf('*/', index + 2);
      const stop = end === -1 ? css.length : end + 2;
      out += blank(css.slice(index, stop));
      index = stop;
      continue;
    }
    const char = css[index];
    if (char === '"' || char === "'") {
      let stop = index + 1;
      while (stop < css.length) {
        if (css[stop] === '\\') stop += 2;
        else if (css[stop] === char) {
          stop += 1;
          break;
        } else stop += 1;
      }
      out += blank(css.slice(index, stop));
      index = stop;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mentions(text, name) {
  return new RegExp(`(?<![\\w-])${escapeRegExp(name)}(?![\\w-])`).test(text);
}

function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth = Math.max(0, depth - 1);
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function stripBracketed(selector) {
  let out = '';
  let depth = 0;
  for (const char of selector) {
    if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth = Math.max(0, depth - 1);
    else if (depth === 0) out += char;
  }
  return out;
}

function selectorClasses(selector) {
  return [...stripBracketed(selector).matchAll(CLASS_TOKEN)].map((match) => match[1]);
}

function preludes(css) {
  const clean = sanitize(css);
  const found = [];
  let start = 0;
  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index];
    if (char === '{') {
      found.push(clean.slice(start, index).trim());
      start = index + 1;
    } else if (char === '}' || char === ';') {
      start = index + 1;
    }
  }
  return found;
}

function names(css, pattern) {
  return [...sanitize(css).matchAll(pattern)].map((match) => match[1]).sort();
}

export function definedClasses(css) {
  const classes = new Set();
  for (const prelude of preludes(css)) {
    if (prelude.startsWith('@')) continue;
    for (const part of splitTopLevel(prelude, ',')) {
      for (const name of selectorClasses(part)) classes.add(name);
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
  const inUse = (name) => mentions(external, name) || mentions(applied, name);
  const animations = [...names(css, ANIMATION), external].join(' ');
  const findings = [];
  for (const name of definedClasses(css)) if (!inUse(name)) findings.push({ name, kind: 'class' });
  for (const name of definedUtilities(css)) if (!inUse(name)) findings.push({ name, kind: 'utility' });
  for (const name of definedKeyframes(css)) if (!mentions(animations, name)) findings.push({ name, kind: 'keyframes' });
  return findings;
}

function matchingBrace(clean, open) {
  let depth = 0;
  for (let index = open; index < clean.length; index += 1) {
    if (clean[index] === '{') depth += 1;
    else if (clean[index] === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return clean.length - 1;
}

function fixRange(css, clean, start, end, dead) {
  let out = '';
  let cursor = start;
  let segmentStart = start;
  let index = start;
  while (index < end) {
    const char = clean[index];
    if (char === ';' || char === '}') {
      segmentStart = index + 1;
      index += 1;
      continue;
    }
    if (char !== '{') {
      index += 1;
      continue;
    }
    const close = matchingBrace(clean, index);
    const prelude = clean.slice(segmentStart, index);
    const trimmed = prelude.trim();
    const utility = /^@utility\s+([A-Za-z_][\w-]*)/.exec(trimmed);
    const keyframes = /^@keyframes\s+([A-Za-z_][\w-]*)/.exec(trimmed);
    const drop =
      (utility !== null && dead.utility.has(utility[1])) || (keyframes !== null && dead.keyframes.has(keyframes[1]));
    out += css.slice(cursor, segmentStart);
    if (drop) {
      cursor = close + 1;
    } else if (CONTAINER_AT_RULE.test(trimmed)) {
      out += css.slice(segmentStart, index + 1);
      out += fixRange(css, clean, index + 1, close, dead);
      out += css[close];
      cursor = close + 1;
    } else if (trimmed.startsWith('@')) {
      out += css.slice(segmentStart, close + 1);
      cursor = close + 1;
    } else {
      const selectors = splitTopLevel(prelude, ',');
      const kept = selectors.filter(
        (selector) => !selectorClasses(selector).some((name) => dead.class.has(name)),
      );
      if (kept.length === selectors.length) {
        out += css.slice(segmentStart, close + 1);
      } else if (kept.length > 0) {
        out += `${kept.map((selector) => selector.trim()).join(', ')} ${css.slice(index, close + 1)}`;
      }
      cursor = close + 1;
    }
    index = close + 1;
    segmentStart = index;
  }
  out += css.slice(cursor, end);
  return out;
}

export function fixDeadCss(css, findings) {
  const dead = { class: new Set(), utility: new Set(), keyframes: new Set() };
  for (const finding of findings) dead[finding.kind].add(finding.name);
  return fixRange(css, sanitize(css), 0, css.length, dead).replace(/\n{3,}/g, '\n\n');
}

export function describeFinding(finding) {
  if (finding.kind === 'class') return `${CSS_FILE}: .${finding.name} is defined but never used - delete the rule`;
  if (finding.kind === 'utility') return `${CSS_FILE}: @utility ${finding.name} is never used - delete it`;
  return `${CSS_FILE}: @keyframes ${finding.name} is never referenced by an animation - delete it`;
}

function trackedFiles(root) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
}

export function run(root, fix = false) {
  const target = path.join(root, CSS_FILE);
  const others = Object.fromEntries(
    trackedFiles(root)
      .filter((file) => file !== CSS_FILE && TEXT_FILE.test(file))
      .map((file) => [file, readFileSync(path.join(root, file), 'utf8')]),
  );
  let css = readFileSync(target, 'utf8');
  let findings = findDeadCss(css, others);
  if (fix && findings.length > 0) {
    css = fixDeadCss(css, findings);
    writeFileSync(target, css);
    findings = findDeadCss(css, others);
  }
  return findings;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const findings = run(root, process.argv.includes('--fix'));
  for (const finding of findings) console.error(describeFinding(finding));
  if (findings.length > 0) {
    console.error(`\n${findings.length} dead CSS definition(s) in ${CSS_FILE}.`);
    process.exit(1);
  }
  console.log('css: every custom class, utility and keyframes block is used.');
}
