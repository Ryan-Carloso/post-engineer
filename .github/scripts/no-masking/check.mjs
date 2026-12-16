#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SOURCE_ROOTS = ['apps/web/app/', 'apps/web/lib/', 'apps/mcp/src/'];
export const BASELINE_PATH = '.github/scripts/no-masking/baseline.json';
export const NULLISH_EMPTY_SINGLE = /\?\?\s*''/g;
export const NULLISH_EMPTY_DOUBLE = /\?\?\s*""/g;
export const NULLISH_EMPTY_ARRAY = /\?\?\s*\[\s*\]/g;
export const EMPTY_CATCH = /catch\s*(\([^)]*\)\s*)?\{\s*\}/g;
export const OR_EMPTY_SINGLE = /\|\|\s*''/g;
export const OR_EMPTY_DOUBLE = /\|\|\s*""/g;
export const OR_EMPTY_ARRAY = /\|\|\s*\[\s*\]/g;
export const EMPTY_CATCH_CALLBACK = /\.catch\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/g;

const SOURCE_FILE = /\.(ts|tsx)$/;
const NOT_PRODUCTION = /(^|\/)__tests__\/|\.test\.(ts|tsx)$|(^|\/)database\.gen\.ts$/;
const PATTERNS = [
  ['nullishEmptySingle', NULLISH_EMPTY_SINGLE],
  ['nullishEmptyDouble', NULLISH_EMPTY_DOUBLE],
  ['nullishEmptyArray', NULLISH_EMPTY_ARRAY],
  ['emptyCatch', EMPTY_CATCH],
  ['orEmptySingle', OR_EMPTY_SINGLE],
  ['orEmptyDouble', OR_EMPTY_DOUBLE],
  ['orEmptyArray', OR_EMPTY_ARRAY],
  ['emptyCatchCallback', EMPTY_CATCH_CALLBACK],
];

export function selectSources(paths) {
  return paths.filter(
    (path) =>
      SOURCE_ROOTS.some((root) => path.startsWith(root)) && SOURCE_FILE.test(path) && !NOT_PRODUCTION.test(path),
  );
}

function countPattern(text, pattern) {
  const fresh = new RegExp(pattern.source, 'g');
  const matches = text.match(fresh);
  return matches === null ? 0 : matches.length;
}

function countEmptyCatches(text) {
  let count = countPattern(text, EMPTY_CATCH);
  const opening = /catch\s*(\([^)]*\)\s*)?\{/g;
  let match;
  while ((match = opening.exec(text)) !== null) {
    let index = opening.lastIndex;
    let sawComment = false;
    let commentOnly = true;
    for (;;) {
      while (index < text.length && /\s/.test(text[index])) index += 1;
      if (text.startsWith('//', index)) {
        sawComment = true;
        const newline = text.indexOf('\n', index);
        index = newline === -1 ? text.length : newline + 1;
        continue;
      }
      if (text.startsWith('/*', index)) {
        const end = text.indexOf('*/', index + 2);
        if (end === -1) {
          commentOnly = false;
          break;
        }
        sawComment = true;
        index = end + 2;
        continue;
      }
      break;
    }
    if (commentOnly && sawComment && text[index] === '}') count += 1;
  }
  return count;
}

export function countMasking(text) {
  const counts = {};
  let total = 0;
  for (const [key, pattern] of PATTERNS) {
    const count = key === 'emptyCatch' ? countEmptyCatches(text) : countPattern(text, pattern);
    counts[key] = count;
    total += count;
  }
  counts.total = total;
  return counts;
}

function totalOf(value) {
  if (typeof value === 'number') return value;
  if (typeof value?.total === 'number') return value.total;
  if (value !== null && typeof value === 'object') {
    return Object.entries(value)
      .filter(([key]) => key !== 'total')
      .reduce((sum, [, count]) => sum + (typeof count === 'number' ? count : 0), 0);
  }
  return Number.NaN;
}

export function findViolations(current, baseline) {
  const currentTotal = totalOf(current);
  const baselineTotal = totalOf(baseline);
  if (!Number.isFinite(currentTotal) || !Number.isFinite(baselineTotal)) {
    return [
      {
        file: BASELINE_PATH,
        line: 1,
        message: `masking counts must be numbers (current ${currentTotal}, baseline ${baselineTotal})`,
      },
    ];
  }
  const violations = [];
  if (baseline !== null && typeof baseline === 'object' && current !== null && typeof current === 'object') {
    for (const [key] of PATTERNS) {
      const base = typeof baseline[key] === 'number' ? baseline[key] : 0;
      const now = typeof current[key] === 'number' ? current[key] : 0;
      if (now > base) {
        violations.push({
          file: BASELINE_PATH,
          line: 1,
          message: `masking pattern ${key} count ${now} exceeds baseline ${base}; remove the new masking site instead of raising the baseline`,
        });
      } else if (now < base) {
        violations.push({
          file: BASELINE_PATH,
          line: 1,
          message:
            `masking pattern ${key} count ${now} is below baseline ${base}; ` +
            `lower "${key}" in ${BASELINE_PATH} to ${now} so the per-pattern ratchet only moves down`,
        });
      }
    }
  }
  if (currentTotal > baselineTotal) {
    violations.push({
      file: BASELINE_PATH,
      line: 1,
      message:
        `masking count ${currentTotal} exceeds baseline ${baselineTotal}; ` +
        `remove the new ?? '' / ?? "" / ?? [] fallback or empty catch instead of raising the baseline`,
    });
  }
  if (violations.length > 0) return violations;
  if (currentTotal < baselineTotal) {
    return [
      {
        file: BASELINE_PATH,
        line: 1,
        message:
          `masking count ${currentTotal} is below baseline ${baselineTotal}; ` +
          `lower "total" in ${BASELINE_PATH} to ${currentTotal} so the ratchet only moves down`,
      },
    ];
  }
  return [];
}

export function parseBaseline(data) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return { total: null, patterns: null, errors: [`${BASELINE_PATH} must be an object with a "total" number`] };
  }
  const allowed = new Set(['total', ...PATTERNS.map(([key]) => key)]);
  const unknown = Object.keys(data).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    return { total: null, patterns: null, errors: [`${BASELINE_PATH} has unknown baseline key(s): ${unknown.join(', ')}`] };
  }
  if (typeof data.total !== 'number' || !Number.isInteger(data.total) || data.total < 0) {
    return { total: null, patterns: null, errors: [`${BASELINE_PATH}.total must be a non-negative integer`] };
  }
  const patterns = {};
  for (const [key] of PATTERNS) {
    const value = data[key];
    if (value !== undefined && (typeof value !== 'number' || !Number.isInteger(value) || value < 0)) {
      return { total: null, patterns: null, errors: [`${BASELINE_PATH}.${key} must be a non-negative integer`] };
    }
    patterns[key] = value === undefined ? null : value;
  }
  return { total: data.total, patterns, errors: [] };
}

export function run(root) {
  const tracked = execFileSync('git', ['ls-files', 'apps/web/app', 'apps/web/lib', 'apps/mcp/src'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
  const files = selectSources(tracked);
  const counts = { total: 0 };
  for (const [key] of PATTERNS) counts[key] = 0;
  for (const file of files) {
    const perFile = countMasking(readFileSync(join(root, file), 'utf8'));
    for (const key of Object.keys(counts)) counts[key] += perFile[key];
  }
  const { total, patterns, errors } = parseBaseline(JSON.parse(readFileSync(join(root, BASELINE_PATH), 'utf8')));
  const baselineArg = patterns === null ? total : { ...patterns, total };
  const violations = [
    ...errors.map((message) => ({ file: BASELINE_PATH, line: 1, message })),
    ...(total === null ? [] : findViolations(counts, baselineArg)),
  ];
  return { files, counts, baseline: total, violations };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const { counts, baseline, violations } = run(root);
  for (const violation of violations) {
    console.log(`::error file=${violation.file},line=${violation.line}::${violation.message}`);
  }
  console.log(
    `no-masking: ${counts.total} masking site(s) ` +
      `(?? '' ${counts.nullishEmptySingle}, ?? "" ${counts.nullishEmptyDouble}, ?? [] ${counts.nullishEmptyArray}, empty catch ${counts.emptyCatch}, || '' ${counts.orEmptySingle}, || "" ${counts.orEmptyDouble}, || [] ${counts.orEmptyArray}, empty catch callback ${counts.emptyCatchCallback}), ` +
      `baseline ${baseline}, ${violations.length} violation(s)`,
  );
  process.exit(violations.length === 0 ? 0 : 1);
}
