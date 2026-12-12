import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

export const SOURCE_ROOTS = ['apps/web/app/', 'apps/web/lib/'];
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

export function resolveImport(fromFile, specifier, knownFiles) {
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

export function callName(ts, node) {
  if (!ts.isCallExpression(node)) return null;
  if (ts.isIdentifier(node.expression)) return node.expression.text;
  if (ts.isPropertyAccessExpression(node.expression)) return node.expression.name.text;
  return null;
}

export function stringArg(ts, node, index = 0) {
  const arg = node.arguments[index];
  return arg !== undefined && ts.isStringLiteral(arg) ? arg.text : null;
}

function unwrapAs(ts, node) {
  let current = node;
  while (ts.isAsExpression(current) || ts.isParenthesizedExpression(current)) current = current.expression;
  return current;
}

export function chainReadsTable(ts, node, table) {
  let current = node;
  while (current !== undefined) {
    if (ts.isCallExpression(current) && callName(ts, current) === 'from') {
      const arg = current.arguments[0];
      if (arg !== undefined && ts.isStringLiteral(unwrapAs(ts, arg)) && unwrapAs(ts, arg).text === table) return true;
    }
    if (ts.isCallExpression(current) || ts.isPropertyAccessExpression(current)) {
      current = unwrapAs(ts, current.expression);
    } else {
      return false;
    }
  }
  return false;
}

export function filesReachingMarker(scans, maxDepth) {
  const byFile = new Map(scans.map((scan) => [scan.file, scan]));
  const knownFiles = new Set(byFile.keys());
  const memo = new Map();

  const reaches = (file, depth, seen) => {
    const scan = byFile.get(file);
    if (scan === undefined) return false;
    if (scan.validated) return true;
    if (depth >= maxDepth) return false;
    const key = `${file}:${depth}`;
    if (memo.has(key)) return memo.get(key);
    if (seen.has(file)) return false;
    seen.add(file);
    const result = scan.imports.some((specifier) => {
      const resolved = resolveImport(file, specifier, knownFiles);
      return resolved !== null && reaches(resolved, depth + 1, seen);
    });
    seen.delete(file);
    memo.set(key, result);
    return result;
  };

  return new Set(scans.filter((scan) => reaches(scan.file, 0, new Set())).map((scan) => scan.file));
}

export function sinkViolations(scans, entries, { maxDepth, allowlistPath, staleMessage, missingMessage }) {
  const violations = [];
  const reached = filesReachingMarker(scans, maxDepth);
  const exempt = new Map(entries.map((entry) => [`${entry.file} ${entry.sink}`, entry]));
  const present = new Set();

  for (const scan of scans) {
    for (const sink of scan.sinks) {
      const key = `${sink.file} ${sink.kind}`;
      present.add(key);
      const entry = exempt.get(key);
      if (reached.has(sink.file) && entry !== undefined) {
        violations.push({ file: sink.file, line: sink.line, message: staleMessage(sink, entry) });
      }
      if (!reached.has(sink.file) && entry === undefined) {
        violations.push({ file: sink.file, line: sink.line, message: missingMessage(sink) });
      }
    }
  }

  for (const entry of entries) {
    if (!present.has(`${entry.file} ${entry.sink}`)) {
      violations.push({ file: allowlistPath, line: 1, message: `allowlist entry ${entry.sink} ${entry.file} names no sink` });
    }
  }
  return violations;
}

export function reportSinkCheck(label, sinks, violations) {
  for (const violation of violations) {
    console.log(`::error file=${violation.file},line=${violation.line}::${violation.message}`);
  }
  console.log(`${label}: ${sinks.length} sink(s), ${violations.length} violation(s)`);
  return violations.length === 0 ? 0 : 1;
}

export function importsOf(ts, source) {
  const imports = [];
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      imports.push(statement.moduleSpecifier.text);
    }
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier)) {
      imports.push(statement.moduleSpecifier.text);
    }
  }
  return imports;
}

function scanTrackedSources(root, scanSource) {
  const tracked = execFileSync('git', ['ls-files', 'apps/web/app', 'apps/web/lib'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
  return selectSources(tracked).map((file) => scanSource(file, readFileSync(join(root, file), 'utf8')));
}

export function runAllowlistScan(root, { scanSource, parseAllowlist, allowlistPath }) {
  const scans = scanTrackedSources(root, scanSource);
  const { entries, errors } = parseAllowlist(JSON.parse(readFileSync(join(root, allowlistPath), 'utf8')));
  return { scans, entries, errors };
}

export function runSinkCheck(root, { scanSource, parseAllowlist, allowlistPath, findViolations }) {
  const { scans, entries, errors } = runAllowlistScan(root, { scanSource, parseAllowlist, allowlistPath });
  const violations = [
    ...errors.map((message) => ({ file: allowlistPath, line: 1, message })),
    ...findViolations(scans, entries),
  ];
  return { sinks: scans.flatMap((scan) => scan.sinks), violations };
}

export function runSinkCheckCli(label, run) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const { sinks, violations } = run(root);
  process.exit(reportSinkCheck(label, sinks, violations));
}
