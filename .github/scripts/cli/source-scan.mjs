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

export function scanTrackedSources(root, scanSource) {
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
