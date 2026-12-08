#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanSource, MUTATING_METHODS } from './scan.mjs';
import { exemptionProblem, parseTypedAllowlist } from '../cli/allowlist.mjs';

export const SOURCE_ROOTS = ['apps/web/app/', 'apps/web/lib/'];
export const ALLOWLIST_PATH = '.github/scripts/route-validation/allowlist.json';
export const EXEMPTION_KINDS = {
  'multipart-validated-by-helper': 'multipart body validated inside a helper that reads the form data',
  'query-and-params-only': 'handler reads only query string and route params, never the request body',
  'webhook-signature-verified': 'webhook handler verifies the provider signature before acting on the payload',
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

export function isRouteFile(file) {
  return file.startsWith('apps/web/app/api/') && file.endsWith('/route.ts');
}

export function parseAllowlist(data) {
  return parseTypedAllowlist(data, {
    path: ALLOWLIST_PATH,
    keys: 'file,kind,method,reason',
    keyLabel: 'file, method, kind, reason',
    validateEntry: (entry, at) => {
      if (typeof entry.file !== 'string' || !isRouteFile(entry.file)) {
        return `${at}.file must be a route file under apps/web/app/api ending in /route.ts`;
      }
      if (typeof entry.method !== 'string' || !MUTATING_METHODS.includes(entry.method)) {
        return `${at}.method must be one of ${MUTATING_METHODS.join(', ')}`;
      }
      return exemptionProblem(entry, at, EXEMPTION_KINDS, MIN_REASON_LENGTH);
    },
    identity: (entry) => `${entry.file} ${entry.method}`,
    duplicateLabel: (entry) => `${entry.method} ${entry.file}`,
  });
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
  const validated = new Set();
  for (const scan of scans) {
    let frontier = [scan.file];
    const seen = new Set([scan.file]);
    let found = byFile.get(scan.file)?.validated === true;
    for (let depth = 0; depth < MAX_IMPORT_DEPTH && !found; depth += 1) {
      const next = [];
      for (const file of frontier) {
        const current = byFile.get(file);
        if (current === undefined) continue;
        for (const specifier of current.imports) {
          const resolved = resolveImport(file, specifier, knownFiles);
          if (resolved === null || seen.has(resolved)) continue;
          seen.add(resolved);
          next.push(resolved);
          if (byFile.get(resolved)?.validated === true) found = true;
        }
      }
      frontier = next;
    }
    if (found) validated.add(scan.file);
  }
  return validated;
}

function methodName(entry) {
  return typeof entry === 'string' ? entry : entry.method;
}

function methodLine(entry) {
  return typeof entry === 'string' ? 1 : entry.line;
}

export function findViolations(scans, entries) {
  const violations = [];
  const validated = validatedFiles(scans);
  const exempt = new Map(entries.map((entry) => [`${entry.file} ${entry.method}`, entry]));
  const present = new Set();
  const covered = new Set();

  for (const scan of scans) {
    if (!isRouteFile(scan.file)) continue;
    for (const rawMethod of scan.methods) {
      const method = methodName(rawMethod);
      const key = `${scan.file} ${method}`;
      present.add(key);
      if (!scan.hasBodyRead) continue;
      if (validated.has(scan.file)) continue;
      covered.add(key);
      const entry = exempt.get(key);
      if (entry === undefined) {
        violations.push({
          file: scan.file,
          line: methodLine(rawMethod),
          method,
          message:
            `${method} reads a request body without reaching validation ` +
            `(a validate*/parse*/check* call, .safeParse(, or .parse() in this file or its local import closure); ` +
            `validate first or add a typed entry in ${ALLOWLIST_PATH}`,
        });
      }
    }
  }

  for (const entry of entries) {
    const key = `${entry.file} ${entry.method}`;
    if (!present.has(key)) {
      violations.push({
        file: ALLOWLIST_PATH,
        line: 1,
        method: entry.method,
        message: `allowlist entry ${entry.method} ${entry.file} names no mutating route handler`,
      });
    } else if (!covered.has(key)) {
      violations.push({
        file: ALLOWLIST_PATH,
        line: 1,
        method: entry.method,
        message: `allowlist entry ${entry.method} ${entry.file} is stale; the handler needs no exemption (${entry.kind})`,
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
  const routes = scans.filter((scan) => isRouteFile(scan.file) && scan.methods.length > 0);
  return { scans, routes, violations };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const { routes, violations } = run(root);
  for (const violation of violations) {
    console.log(`::error file=${violation.file},line=${violation.line}::${violation.message}`);
  }
  const handlers = routes.reduce((total, route) => total + route.methods.length, 0);
  console.log(`route-validation: ${handlers} mutating handler(s) in ${routes.length} route file(s), ${violations.length} violation(s)`);
  process.exit(violations.length === 0 ? 0 : 1);
}
