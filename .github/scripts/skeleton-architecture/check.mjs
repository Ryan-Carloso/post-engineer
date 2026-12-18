#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';

export const STATE_CONTEXT_PROPS = [
  'weeks',
  'week',
  'months',
  'month',
  'year',
  'date',
  'selected',
  'selectedDay',
  'selectedDate',
  'persona',
  'personaId',
  'account',
  'accountId',
  'provider',
  'providerId',
];

const SHIMMER_EXEMPTIONS = new Set([
  'apps/web/app/globals.css',
  'apps/web/eslint.config.mjs',
  'apps/web/cypress/capture-mode.ts',
]);

const STATE_CONTEXT_PREFIXES = ['selected', 'persona', 'account', 'provider'];

const SOURCE = /\.(ts|tsx)$/;
const SKIPPED = /(^|\/)(__tests__|__mocks__|test|tests|spec|node_modules|cypress)(\/|$)/;
const STORY_STATE_PROP_PATTERN = [
  ...STATE_CONTEXT_PROPS,
  ...STATE_CONTEXT_PREFIXES.map((prefix) => `${prefix}\\w+`),
].join('|');

export function selectSources(paths) {
  return paths.filter(
    (path) =>
      path.startsWith('apps/web/') &&
      SOURCE.test(path) &&
      !SKIPPED.test(path) &&
      !/\.(test|spec)\.[a-z]+$/.test(path),
  );
}

function lineAt(text, index) {
  return text.slice(0, index).split('\n').length;
}

function isStateContextProp(name) {
  return (
    STATE_CONTEXT_PROPS.includes(name) ||
    STATE_CONTEXT_PREFIXES.some((prefix) => name.startsWith(prefix) && name.length > prefix.length)
  );
}

function statePropsIn(params) {
  const identifiers = params.match(/[A-Za-z_$][\w$]*/g) ?? [];
  return [...new Set(identifiers.filter(isStateContextProp))];
}

function balancedParams(text, openIndex) {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    if (text[index] === '(') depth += 1;
    else if (text[index] === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(openIndex + 1, index);
    }
  }
  return text.slice(openIndex + 1);
}

function* skeletonExports(text) {
  for (const match of text.matchAll(/export\s+(?:default\s+)?function\s+(\w*Skeleton\w*)\s*(?:<[^;]*?>)?\s*\(/gs)) {
    const openIndex = match.index + match[0].length - 1;
    yield { name: match[1], params: balancedParams(text, openIndex), index: match.index };
  }
  for (const match of text.matchAll(
    /export\s+const\s+(\w*Skeleton\w*)(?:\s*:\s*[^\n=;]+)?\s*=\s*(?:(?:memo|forwardRef)\s*(?:<[^;]*?>)?\s*)?\(/gs,
  )) {
    const openIndex = match.index + match[0].length - 1;
    yield { name: match[1], params: balancedParams(text, openIndex), index: match.index };
  }
  for (const match of text.matchAll(/export\s+const\s+(\w*Skeleton\w*)(?:\s*:\s*[^\n=;]+)?\s*=\s*(\w+)\s*=>/gs)) {
    yield { name: match[1], params: match[2] ?? '', index: match.index };
  }
}

export function findViolations(files) {
  const violations = [];
  for (const { path, text } of files) {
    const base = posix.basename(path).toLowerCase();
    const isStory = path.endsWith('.stories.tsx') || path.endsWith('.stories.ts');

    for (const { name, params, index } of skeletonExports(text)) {
      for (const prop of statePropsIn(params)) {
        violations.push({
          file: path,
          line: lineAt(text, index),
          message: `${name} takes state-context prop "${prop}"; fix the skeleton structure inside the component`,
        });
      }
    }

    const normalizedPath = path.replace(/^\.\//, '');
    if (text.includes('skeleton-shimmer') && !SHIMMER_EXEMPTIONS.has(normalizedPath)) {
      const allowed = !isStory && base.includes('skeleton');
      if (!allowed) {
        for (const match of text.matchAll(/skeleton-shimmer/g)) {
          violations.push({
            file: path,
            line: lineAt(text, match.index),
            message: isStory
              ? 'stories render skeleton components, never the skeleton-shimmer class directly'
              : 'skeleton-shimmer belongs in a named *Skeleton component in a *-skeleton file, not inline',
          });
        }
      }
    }

    if (isStory) {
      for (const match of text.matchAll(new RegExp(`<([A-Z]\\w*Skeleton\\w*)[^>]*?(?<![-\\w])(${STORY_STATE_PROP_PATTERN})\\s*=`, 'gs'))) {
        violations.push({
          file: path,
          line: lineAt(text, match.index),
          message: `story passes state-context prop "${match[2]}" to ${match[1]}; skeletons are fixed inside the component`,
        });
      }
    }
  }
  return violations;
}

export function run(root) {
  const tracked = execFileSync('git', ['ls-files', '--cached'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
  const files = selectSources(tracked).map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }));
  return findViolations(files);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const violations = run(root);
  for (const { file, line, message } of violations) {
    if (process.env.GITHUB_ACTIONS === 'true') console.log(`::error file=${file},line=${line}::${message}`);
    else console.log(`${file}:${line} ${message}`);
  }
  if (violations.length > 0) {
    console.log(`\nskeleton-architecture: ${violations.length} violation(s). See docs/SKELETON_ARCHITECTURE.md.`);
    process.exit(1);
  }
  console.log('skeleton-architecture: clean.');
}
