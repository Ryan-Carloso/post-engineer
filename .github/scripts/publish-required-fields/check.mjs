#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanSource } from './scan.mjs';

export const SOURCE_ROOTS = ['apps/web/app/', 'apps/web/lib/'];
export const ALLOWLIST_PATH = '.github/scripts/publish-required-fields/allowlist.json';
export const SINK_KINDS = [
  'scheduled-posts-insert',
  'scheduled-posts-update',
  'status-assignment',
  'retry-failed-slot',
  'claim-publish-slot',
  'publish-held-media',
  'persist-outcomes-status',
  'update-slot-status',
];
export const EXEMPTION_KINDS = {
  'generic-store': 'generic publisher store write; callers validate the plan before passing fields',
  'publisher-claim': 'publisher claim of an already-ready slot; the slot was validated when it became ready',
  'terminal-outcome': 'terminal published or failed outcome write after a validated publish attempt',
  'cleanup': 'delete, cancel or media cleanup path that never makes a slot publishable',
};
export const MIN_REASON_LENGTH = 20;
export const MAX_IMPORT_DEPTH = 3;

const SOURCE_FILE = /\.(ts|tsx)$/;
const NOT_PRODUCTION = /(^|\/)__tests__\/|\.test\.(ts|tsx)$|(^|\/)database\.gen\.ts$/;

export function selectSources(paths) {
  return paths.filter(
    (path) =>
      SOURCE_ROOTS.some((root) => path.startsWith(root)) && SOURCE_FILE.test(path) && !NOT_PRODUCTION.test(path),
  );
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseAllowlist(data) {
  const errors = [];
  const entries = [];
  if (!Array.isArray(data)) return { entries, errors: [`${ALLOWLIST_PATH} must be a JSON array`] };
  const seen = new Set();
  data.forEach((entry, index) => {
    const at = `${ALLOWLIST_PATH}[${index}]`;
    if (!isPlainObject(entry)) {
      errors.push(`${at} must be an object`);
      return;
    }
    const keys = Object.keys(entry).sort().join(',');
    if (keys !== 'file,kind,reason,sink') {
      errors.push(`${at} must have exactly the keys file, sink, kind, reason (got ${keys})`);
      return;
    }
    const { file, sink, kind, reason } = entry;
    if (typeof file !== 'string' || selectSources([file]).length !== 1) {
      errors.push(`${at}.file must be a production source under ${SOURCE_ROOTS.join(' or ')}`);
    } else if (typeof sink !== 'string' || !SINK_KINDS.includes(sink)) {
      errors.push(`${at}.sink must be one of ${SINK_KINDS.join(', ')}`);
    } else if (typeof kind !== 'string' || !Object.hasOwn(EXEMPTION_KINDS, kind)) {
      errors.push(`${at}.kind must be one of ${Object.keys(EXEMPTION_KINDS).join(', ')}`);
    } else if (typeof reason !== 'string' || reason.trim().length < MIN_REASON_LENGTH) {
      errors.push(`${at}.reason must explain the exemption in at least ${MIN_REASON_LENGTH} characters`);
    } else if (seen.has(`${file} ${sink}`)) {
      errors.push(`${at} duplicates ${sink} ${file}`);
    } else {
      seen.add(`${file} ${sink}`);
      entries.push({ file, sink, kind, reason });
    }
  });
  return { entries, errors };
}

function resolveImport(fromFile, specifier, knownFiles) {
  let base = null;
  if (specifier.startsWith('@/')) base = `apps/web/${specifier.slice(2)}`;
  else if (specifier.startsWith('.')) base = normalize(join(dirname(fromFile), specifier));
  else return null;
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
  ].map((candidate) => normalize(candidate));
  return candidates.find((candidate) => knownFiles.has(candidate)) ?? null;
}

export function validatedFiles(scans) {
  const byFile = new Map(scans.map((scan) => [scan.file, scan]));
  const knownFiles = new Set(byFile.keys());
  const memo = new Map();

  const reachesValidation = (file, depth, seen) => {
    const scan = byFile.get(file);
    if (scan === undefined) return false;
    if (scan.validated) return true;
    if (depth >= MAX_IMPORT_DEPTH) return false;
    const key = `${file}:${depth}`;
    if (memo.has(key)) return memo.get(key);
    if (seen.has(file)) return false;
    seen.add(file);
    const result = scan.imports.some((specifier) => {
      const resolved = resolveImport(file, specifier, knownFiles);
      return resolved !== null && reachesValidation(resolved, depth + 1, seen);
    });
    seen.delete(file);
    memo.set(key, result);
    return result;
  };

  return new Set(scans.filter((scan) => reachesValidation(scan.file, 0, new Set())).map((scan) => scan.file));
}

export function findViolations(scans, entries) {
  const violations = [];
  const validated = validatedFiles(scans);
  const exempt = new Map(entries.map((entry) => [`${entry.file} ${entry.sink}`, entry]));
  const present = new Set();

  for (const scan of scans) {
    for (const sink of scan.sinks) {
      const key = `${sink.file} ${sink.kind}`;
      present.add(key);
      const entry = exempt.get(key);
      if (validated.has(sink.file) && entry !== undefined) {
        violations.push({
          file: sink.file,
          line: sink.line,
          message: `${sink.kind} reaches publish-required-field validation now; delete its stale allowlist entry (${entry.kind})`,
        });
      }
      if (!validated.has(sink.file) && entry === undefined) {
        violations.push({
          file: sink.file,
          line: sink.line,
          message:
            `${sink.kind} can create or move a publishable slot without reaching publish-required-field validation ` +
            `(validatePublishPlan/buildProviderPlan or a wrapper) in this file or its local import closure; ` +
            `validate first or add a typed entry in ${ALLOWLIST_PATH}`,
        });
      }
    }
  }

  for (const entry of entries) {
    if (!present.has(`${entry.file} ${entry.sink}`)) {
      violations.push({
        file: ALLOWLIST_PATH,
        line: 1,
        message: `allowlist entry ${entry.sink} ${entry.file} names no sink`,
      });
    }
  }
  return violations;
}

export function run(root) {
  const tracked = execFileSync('git', ['ls-files', 'apps/web/app', 'apps/web/lib'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
  const scans = selectSources(tracked).map((file) => scanSource(file, readFileSync(join(root, file), 'utf8')));
  const { entries, errors } = parseAllowlist(JSON.parse(readFileSync(join(root, ALLOWLIST_PATH), 'utf8')));
  const violations = [
    ...errors.map((message) => ({ file: ALLOWLIST_PATH, line: 1, message })),
    ...findViolations(scans, entries),
  ];
  const sinks = scans.flatMap((scan) => scan.sinks);
  return { scans, sinks, violations };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const { sinks, violations } = run(root);
  for (const violation of violations) {
    console.log(`::error file=${violation.file},line=${violation.line}::${violation.message}`);
  }
  console.log(`publish-required-fields: ${sinks.length} sink(s), ${violations.length} violation(s)`);
  process.exit(violations.length === 0 ? 0 : 1);
}
