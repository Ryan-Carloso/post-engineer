#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanSource } from './scan.mjs';
import { parseSinkAllowlist } from '../cli/allowlist.mjs';
import { MIN_REASON_LENGTH, SOURCE_ROOTS, reportSinkCheck, runAllowlistScan, selectSources } from '../cli/source-scan.mjs';

export const ALLOWLIST_PATH = '.github/scripts/dispatch-sync/allowlist.json';
export const SINK_KINDS = ['slot-insert', 'slot-update', 'slot-delete', 'slot-rpc'];
export const EXEMPTION_KINDS = {
  'interval-scheduler': 'the interval scheduler writes it; that mode has no wake-up alarms',
  'synced-by-caller': 'every caller syncs the slot alarm itself; the reason names where',
  'no-alarm-needed': 'the write never changes when or whether the slot publishes',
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

function missingMessage(sink) {
  return (
    `${sink.kind} in ${sink.scope} writes a scheduled_posts row, its status, slot_at or publish_not_before ` +
    `without calling syncSlotDispatch or syncSlotsDispatch in the same function; ` +
    `sync after the write succeeds or add a typed entry in ${ALLOWLIST_PATH}`
  );
}

export function findViolations(scans, entries) {
  const violations = [];
  const exempt = new Map(entries.map((entry) => [`${entry.file} ${entry.sink}`, entry]));
  const unsynced = new Set();
  const present = new Set();

  for (const scan of scans) {
    for (const sink of scan.sinks) {
      const key = `${sink.file} ${sink.kind}`;
      present.add(key);
      if (sink.synced) continue;
      unsynced.add(key);
      if (!exempt.has(key)) violations.push({ file: sink.file, line: sink.line, message: missingMessage(sink) });
    }
  }

  for (const entry of entries) {
    const key = `${entry.file} ${entry.sink}`;
    if (!present.has(key)) {
      violations.push({ file: ALLOWLIST_PATH, line: 1, message: `allowlist entry ${entry.sink} ${entry.file} names no sink` });
    } else if (!unsynced.has(key)) {
      violations.push({
        file: entry.file,
        line: 1,
        message: `every ${entry.sink} in ${entry.file} syncs its slot alarm now; delete its stale allowlist entry (${entry.kind})`,
      });
    }
  }
  return violations;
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
  process.exit(reportSinkCheck('dispatch-sync', sinks, violations));
}
