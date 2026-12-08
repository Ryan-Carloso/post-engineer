#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SOURCE_ROOTS = ['apps/web/app/', 'apps/web/lib/'];
export const BASELINE_PATH = '.github/scripts/no-masking/baseline.json';
export const NULLISH_EMPTY_SINGLE = /\?\?\s*''/g;
export const NULLISH_EMPTY_DOUBLE = /\?\?\s*""/g;
export const NULLISH_EMPTY_ARRAY = /\?\?\s*\[\s*\]/g;
export const EMPTY_CATCH = /catch\s*(\([^)]*\)\s*)?\{\s*\}/g;

const SOURCE_FILE = /\.(ts|tsx)$/;
const NOT_PRODUCTION = /(^|\/)__tests__\/|\.test\.(ts|tsx)$|(^|\/)database\.gen\.ts$/;
const PATTERNS = [
  ['nullishEmptySingle', NULLISH_EMPTY_SINGLE],
  ['nullishEmptyDouble', NULLISH_EMPTY_DOUBLE],
  ['nullishEmptyArray', NULLISH_EMPTY_ARRAY],
  ['emptyCatch', EMPTY_CATCH],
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

export function countMasking(text) {
  const counts = {};
  let total = 0;
  for (const [key, pattern] of PATTERNS) {
    const count = countPattern(text, pattern);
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
  if (currentTotal > baselineTotal) {
    return [
      {
        file: BASELINE_PATH,
        line: 1,
        message:
          `masking count ${currentTotal} exceeds baseline ${baselineTotal}; ` +
          `remove the new ?? '' / ?? "" / ?? [] fallback or empty catch instead of raising the baseline`,
      },
    ];
  }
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
    return { total: null, errors: [`${BASELINE_PATH} must be an object with a "total" number`] };
  }
  const keys = Object.keys(data).sort().join(',');
  if (keys !== 'total') {
    return { total: null, errors: [`${BASELINE_PATH} must have exactly the key total (got ${keys})`] };
  }
  if (typeof data.total !== 'number' || !Number.isInteger(data.total) || data.total < 0) {
    return { total: null, errors: [`${BASELINE_PATH}.total must be a non-negative integer`] };
  }
  return { total: data.total, errors: [] };
}

export function run(root) {
  const tracked = execFileSync('git', ['ls-files', 'apps/web/app', 'apps/web/lib'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
  const files = selectSources(tracked);
  const counts = { nullishEmptySingle: 0, nullishEmptyDouble: 0, nullishEmptyArray: 0, emptyCatch: 0, total: 0 };
  for (const file of files) {
    const perFile = countMasking(readFileSync(join(root, file), 'utf8'));
    for (const key of Object.keys(counts)) counts[key] += perFile[key];
  }
  const { total, errors } = parseBaseline(JSON.parse(readFileSync(join(root, BASELINE_PATH), 'utf8')));
  const violations = [
    ...errors.map((message) => ({ file: BASELINE_PATH, line: 1, message })),
    ...(total === null ? [] : findViolations(counts, total)),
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
      `(?? '' ${counts.nullishEmptySingle}, ?? "" ${counts.nullishEmptyDouble}, ?? [] ${counts.nullishEmptyArray}, empty catch ${counts.emptyCatch}), ` +
      `baseline ${baseline}, ${violations.length} violation(s)`,
  );
  process.exit(violations.length === 0 ? 0 : 1);
}
