#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanSource } from './scan.mjs';
import { SOURCE_ROOTS, selectSources } from '../cli/source-scan.mjs';

export { SOURCE_ROOTS, selectSources };

export const UNRESOLVED_CEILING = 31;

function siteMessage(site) {
  if (site.rule === 'validation-code-field') {
    const status = site.status === null ? 'a client-error status' : site.status;
    return (
      `${site.callee} returns ${status} with code VALIDATION_FAILED but no field; ` +
      `name the rejected field with field: '<name>' so the caller can fix the request`
    );
  }
  if (site.rule === 'unresolved-options-field') {
    return (
      `${site.callee} returns ${site.status} with options the gate cannot read (non-literal or spread without a trailing field); ` +
      `inline the options object and name the field with field: '<name>'`
    );
  }
  return `${site.callee} returns 400 without naming a field; add field: '<name>' so the caller can fix the request`;
}

export function findViolations(scans) {
  const violations = [];
  for (const scan of scans) {
    for (const site of scan.sites) {
      violations.push({ file: scan.file, line: site.line, rule: site.rule, message: siteMessage(site) });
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
  const files = selectSources(tracked);
  const scans = files.map((file) => scanSource(file, readFileSync(join(root, file), 'utf8')));
  const judged = scans.reduce((total, scan) => total + scan.judged, 0);
  const unresolved = scans.reduce((total, scan) => total + scan.unresolved, 0);
  return { scans, judged, unresolved, violations: findViolations(scans) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const { judged, unresolved, violations } = run(root);
  for (const violation of violations) {
    console.log(`::error file=${violation.file},line=${violation.line}::${violation.message}`);
  }
  const ratchetOk = unresolved <= UNRESOLVED_CEILING;
  if (!ratchetOk) {
    console.log(
      `::error::api-error-quality: ${unresolved} unresolved api error site(s) exceed the ceiling of ${UNRESOLVED_CEILING}; make the new site readable (literal status and options) or raise the ceiling deliberately`,
    );
  }
  console.log(
    `api-error-quality: ${judged} api error site(s) judged, ${unresolved} unresolved (ceiling ${UNRESOLVED_CEILING}), ${violations.length} violation(s)`,
  );
  process.exit(violations.length === 0 && ratchetOk ? 0 : 1);
}
