#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanSource } from './scan.mjs';
import { parseSinkAllowlist } from '../cli/allowlist.mjs';
import {
  MIN_REASON_LENGTH,
  SOURCE_ROOTS,
  reportSinkCheck,
  runAllowlistScan,
  selectSources,
  sinkViolations,
} from '../cli/source-scan.mjs';

export const ALLOWLIST_PATH = '.github/scripts/expiry-sync/allowlist.json';
export const MAX_SYNC_DEPTH = 2;
export const SINK_KINDS = ['video-upload-expires-at', 'slot-media-expires-at', 'retain-slot-media-rpc', 'retry-failed-slot-rpc'];
export const EXEMPTION_KINDS = {
  'no-alarm-needed': 'the written expiry never needs its own alarm, for example a row that is deleted right after',
  'synced-by-caller': 'every caller syncs the alarm itself; the reason names where',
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

export function findViolations(scans, entries) {
  return sinkViolations(scans, entries, {
    maxDepth: MAX_SYNC_DEPTH,
    allowlistPath: ALLOWLIST_PATH,
    staleMessage: (sink, entry) => `${sink.kind} syncs its expiry alarm now; delete its stale allowlist entry (${entry.kind})`,
    missingMessage: (sink) =>
      `${sink.kind} changes a media expiry without syncing its wake-up alarm ` +
      `(syncMediaExpiry, syncSlotMediaExpiry or syncUploadExpiry) in this file or an import up to ${MAX_SYNC_DEPTH} deep; ` +
      `sync after the write or add a typed entry in ${ALLOWLIST_PATH}`,
  });
}

export function run(root) {
  const { scans, entries, errors } = runAllowlistScan(root, { scanSource, parseAllowlist, allowlistPath: ALLOWLIST_PATH });
  const violations = [
    ...errors.map((message) => ({ file: ALLOWLIST_PATH, line: 1, message })),
    ...findViolations(scans, entries),
  ];
  return { sinks: scans.flatMap((scan) => scan.sinks), violations };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const { sinks, violations } = run(root);
  process.exit(reportSinkCheck('expiry-sync', sinks, violations));
}
