import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function classifyChangedPaths(paths) {
  const cypress = paths.some((file) =>
    file.startsWith('apps/web/') ||
    file === 'cypress.config.ts' ||
    file === 'package.json' ||
    file === 'pnpm-lock.yaml' ||
    file === 'pnpm-workspace.yaml' ||
    file === '.npmrc' ||
    file === 'tsconfig.base.json' ||
    file === 'nx.json' ||
    file === '.github/workflows/ci.yml' ||
    file.startsWith('.github/actions/local-supabase/') ||
    file.startsWith('supabase/migrations/') ||
    file === 'supabase/config.toml' ||
    file.startsWith('.github/scripts/ci-changes/'),
  );
  const migrations = paths.some((file) =>
    file.startsWith('supabase/migrations/') ||
    file === 'supabase/config.toml' ||
    file === 'supabase/schema.snapshot.json' ||
    file.startsWith('scripts/db/'),
  );

  return { cypress, migrations };
}

function main() {
  const base = process.env.BASE_SHA;
  const head = process.env.HEAD_SHA;
  if (base === undefined || head === undefined || base.length === 0 || head.length === 0) {
    throw new Error('BASE_SHA and HEAD_SHA are required');
  }

  const changed = execFileSync('git', ['diff', '--name-only', '--diff-filter=ACMR', `${base}...${head}`], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter((file) => file.length > 0);
  const outputs = classifyChangedPaths(changed);
  process.stdout.write(`cypress=${String(outputs.cypress)}\n`);
  process.stdout.write(`migrations=${String(outputs.migrations)}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
