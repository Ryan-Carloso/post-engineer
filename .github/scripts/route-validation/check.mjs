#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanSource, MUTATING_METHODS } from './scan.mjs';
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
export const ALLOWLIST_PATH = '.github/scripts/route-validation/allowlist.json';
export const EXEMPTION_KINDS = {
  'multipart-validated-by-helper': 'multipart body validated inside a helper that reads the form data',
  'query-and-params-only': 'handler reads only query string and route params, never the request body',
  'webhook-signature-verified': 'webhook handler verifies the provider signature before acting on the payload',
};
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

function methodField(entry, field, fallback) {
  if (entry === null || typeof entry !== 'object') return fallback;
  return entry[field] === undefined ? fallback : entry[field];
}

function resolveOriginCall(origins, name) {
  if (Object.hasOwn(origins, name)) {
    const origin = origins[name];
    return { origin, importedName: origin.namespace ? null : origin.importedName };
  }
  const dot = name.indexOf('.');
  if (dot <= 0) return null;
  const receiver = name.slice(0, dot);
  if (!Object.hasOwn(origins, receiver)) return null;
  const origin = origins[receiver];
  if (origin.namespace !== true) return null;
  return { origin, importedName: name.slice(dot + 1) };
}

function handlerCallsBodyReadingImport(scan, entry, byFile, knownFiles) {
  const calledNames = methodField(entry, 'calledNames', []);
  const origins = scan.importOriginsByName ?? {};
  for (const name of calledNames) {
    const target = resolveOriginCall(origins, name);
    if (target === null) continue;
    const resolved = resolveImport(scan.file, target.origin.specifier, knownFiles);
    if (resolved !== null && byFile.get(resolved)?.hasBodyRead === true) return true;
  }
  return false;
}

function bindingValidates(file, importedName, depth, seen, byFile, knownFiles) {
  const current = byFile.get(file);
  if (current === undefined) return false;
  const binding = importedName === null ? undefined : current.functionValidations?.[importedName];
  if (binding === undefined) return current.validated === true;
  if (binding.validated === true) return true;
  if (depth >= MAX_IMPORT_DEPTH) return false;
  const key = `${file}:${importedName}`;
  if (seen.has(key)) return false;
  seen.add(key);
  const origins = current.importOriginsByName ?? {};
  for (const called of binding.calledNames ?? []) {
    const target = resolveOriginCall(origins, called);
    if (target === null) continue;
    const resolved = resolveImport(file, target.origin.specifier, knownFiles);
    if (resolved === null) continue;
    if (bindingValidates(resolved, target.importedName, depth + 1, seen, byFile, knownFiles)) {
      return true;
    }
  }
  return false;
}

function handlerReachesValidation(scan, entry, byFile, knownFiles) {
  const calledNames = methodField(entry, 'calledNames', []);
  const origins = scan.importOriginsByName ?? {};
  for (const name of calledNames) {
    const target = resolveOriginCall(origins, name);
    if (target === null) continue;
    const resolved = resolveImport(scan.file, target.origin.specifier, knownFiles);
    if (resolved === null) continue;
    if (bindingValidates(resolved, target.importedName, 1, new Set(), byFile, knownFiles)) {
      return true;
    }
  }
  return false;
}

function methodName(entry) {
  return typeof entry === 'string' ? entry : entry.method;
}

function methodLine(entry) {
  return typeof entry === 'string' ? 1 : entry.line;
}

export function findViolations(scans, entries) {
  const violations = [];
  const byFile = new Map(scans.map((scan) => [scan.file, scan]));
  const knownFiles = new Set(byFile.keys());
  const exempt = new Map(entries.map((entry) => [`${entry.file} ${entry.method}`, entry]));
  const present = new Set();
  const covered = new Set();

  for (const scan of scans) {
    if (!isRouteFile(scan.file)) continue;
    for (const rawMethod of scan.methods) {
      const method = methodName(rawMethod);
      const key = `${scan.file} ${method}`;
      present.add(key);
      if (
        !methodField(rawMethod, 'hasBodyRead', scan.hasBodyRead) &&
        !handlerCallsBodyReadingImport(scan, rawMethod, byFile, knownFiles)
      ) {
        continue;
      }
      const afterWrite = methodField(rawMethod, 'validationAfterWrite', false) === true;
      const afterResponse = methodField(rawMethod, 'validationAfterResponse', false) === true;
      const outOfOrder = afterWrite || afterResponse;
      if (!outOfOrder && methodField(rawMethod, 'validated', false) === true) continue;
      if (!outOfOrder && handlerReachesValidation(scan, rawMethod, byFile, knownFiles)) continue;
      covered.add(key);
      const entry = exempt.get(key);
      if (entry === undefined) {
        violations.push({
          file: scan.file,
          line: methodLine(rawMethod),
          method,
          message: afterResponse
            ? `${method} validates the request body after returning a success response; move validation before the first success response or add a typed entry in ${ALLOWLIST_PATH}`
            : afterWrite
              ? `${method} writes before validating the request body; move validation before the first write or add a typed entry in ${ALLOWLIST_PATH}`
              : `${method} reads a request body without reaching validation ` +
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
  const { scans, entries, errors } = runAllowlistScan(root, {
    scanSource,
    parseAllowlist,
    allowlistPath: ALLOWLIST_PATH,
  });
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
