#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanSource } from './scan.mjs';
import { exemptionProblem, parseTypedAllowlist } from '../cli/allowlist.mjs';
import {
  SOURCE_ROOTS,
  MIN_REASON_LENGTH,
  MAX_IMPORT_DEPTH,
  selectSources,
  resolveImport,
  runAllowlistScan,
} from '../cli/source-scan.mjs';

export { SOURCE_ROOTS, MIN_REASON_LENGTH, MAX_IMPORT_DEPTH, selectSources };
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
export function parseAllowlist(data) {
  return parseTypedAllowlist(data, {
    path: ALLOWLIST_PATH,
    keys: 'file,kind,reason,sink',
    keyLabel: 'file, sink, kind, reason',
    validateEntry: (entry, at) => {
      if (typeof entry.file !== 'string' || selectSources([entry.file]).length !== 1) {
        return `${at}.file must be a production source under ${SOURCE_ROOTS.join(' or ')}`;
      }
      if (typeof entry.sink !== 'string' || !SINK_KINDS.includes(entry.sink)) {
        return `${at}.sink must be one of ${SINK_KINDS.join(', ')}`;
      }
      return exemptionProblem(entry, at, EXEMPTION_KINDS, MIN_REASON_LENGTH);
    },
    identity: (entry) => `${entry.file} ${entry.sink}`,
    duplicateLabel: (entry) => `${entry.sink} ${entry.file}`,
  });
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
  const { scans, entries, errors } = runAllowlistScan(root, {
    scanSource,
    parseAllowlist,
    allowlistPath: ALLOWLIST_PATH,
  });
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
