#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanSource } from './scan.mjs';
import { parseSinkAllowlist } from '../cli/allowlist.mjs';
import {
  SOURCE_ROOTS,
  MIN_REASON_LENGTH,
  MAX_IMPORT_DEPTH,
  selectSources,
  runAllowlistScan,
  filesReachingMarker,
  sinkViolations,
  reportSinkCheck,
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
  return parseSinkAllowlist(data, {
    path: ALLOWLIST_PATH,
    sinkKinds: SINK_KINDS,
    exemptionKinds: EXEMPTION_KINDS,
    selectSources,
    sourceRoots: SOURCE_ROOTS,
    minReasonLength: MIN_REASON_LENGTH,
  });
}

export function validatedFiles(scans) {
  return filesReachingMarker(scans, MAX_IMPORT_DEPTH);
}

export function findViolations(scans, entries) {
  const violations = sinkViolations(scans, entries, {
    maxDepth: MAX_IMPORT_DEPTH,
    allowlistPath: ALLOWLIST_PATH,
    staleMessage: (sink, entry) =>
      `${sink.kind} reaches publish-required-field validation now; delete its stale allowlist entry (${entry.kind})`,
    missingMessage: (sink) =>
      `${sink.kind} can create or move a publishable slot without reaching publish-required-field validation ` +
      `(validatePublishPlan/buildProviderPlan or a wrapper) in this file or its local import closure; ` +
      `validate first or add a typed entry in ${ALLOWLIST_PATH}`,
  });
  const exempt = new Set(entries.map((entry) => `${entry.file} ${entry.sink}`));
  for (const scan of scans) {
    for (const sink of scan.sinks) {
      if (sink.outOfOrder !== true) continue;
      if (exempt.has(`${sink.file} ${sink.kind}`)) continue;
      if (violations.some((violation) => violation.file === sink.file && violation.line === sink.line)) continue;
      violations.push({
        file: sink.file,
        line: sink.line,
        message:
          `${sink.kind} runs before publish-required-field validation in the same function; ` +
          `validate first (validatePublishPlan/buildProviderPlan or a wrapper) or add a typed entry in ${ALLOWLIST_PATH}`,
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
  process.exit(reportSinkCheck('publish-required-fields', sinks, violations));
}
