import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CYPRESS_PREFIXES = [
  'apps/web/',
  'shared/',
  '.github/actions/local-supabase/',
  'scripts/dev/',
  '.github/scripts/ci-changes/',
  '.github/scripts/cypress-e2e/',
  'supabase/migrations/',
];

const CYPRESS_FILES = new Set([
  'cypress.config.ts',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.npmrc',
  'tsconfig.base.json',
  'nx.json',
  'VERSION',
  'supabase/config.toml',
  '.github/workflows/ci.yml',
]);

const MIGRATION_PREFIXES = ['supabase/migrations/', 'scripts/db/', '.github/scripts/ci-changes/'];

const MIGRATION_FILES = new Set([
  'supabase/config.toml',
  'supabase/schema.snapshot.json',
  '.github/workflows/ci.yml',
]);

const WAKEUP_PREFIXES = ['apps/wakeup/', '.github/scripts/ci-changes/', '.github/actions/setup-pnpm/'];

const WAKEUP_FILES = new Set([
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'nx.json',
  'tsconfig.base.json',
  '.github/workflows/ci.yml',
]);

function matches(file, prefixes, files) {
  return files.has(file) || prefixes.some((prefix) => file.startsWith(prefix));
}

export function classifyChangedPaths(paths) {
  return {
    cypress: paths.some((file) => matches(file, CYPRESS_PREFIXES, CYPRESS_FILES)),
    migrations: paths.some((file) => matches(file, MIGRATION_PREFIXES, MIGRATION_FILES)),
    wakeup: paths.some((file) => matches(file, WAKEUP_PREFIXES, WAKEUP_FILES)),
  };
}

export function changedPaths(base, head, runGit = defaultRunGit) {
  return runGit(['diff', '--name-only', '--no-renames', '-z', `${base}...${head}`])
    .split('\0')
    .filter((file) => file.length > 0);
}

function defaultRunGit(args) {
  return execFileSync('git', args, { encoding: 'utf8' });
}

function main() {
  const base = process.env.BASE_SHA;
  const head = process.env.HEAD_SHA;
  if (base === undefined || head === undefined || base.length === 0 || head.length === 0) {
    throw new Error('BASE_SHA and HEAD_SHA are required');
  }

  const outputs = classifyChangedPaths(changedPaths(base, head));
  process.stdout.write(`cypress=${String(outputs.cypress)}\n`);
  process.stdout.write(`migrations=${String(outputs.migrations)}\n`);
  process.stdout.write(`wakeup=${String(outputs.wakeup)}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
