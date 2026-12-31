import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { changedPaths, classifyChangedPaths } from './detect.mjs';
import { isUiFile } from '../ui-gates/ui-files.mjs';

const CYPRESS_PATHS = [
  'apps/web/app/page.tsx',
  'apps/web/app/api/posts/route.ts',
  'apps/web/components/ui/button.tsx',
  'apps/web/lib/api.ts',
  'apps/web/cypress/e2e/login.cy.ts',
  'apps/web/cypress/support/commands.ts',
  'apps/web/cypress/supabase/seed-e2e.sh',
  'apps/web/public/logo.svg',
  'cypress.config.ts',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.npmrc',
  'tsconfig.base.json',
  'nx.json',
  'VERSION',
  'shared/contracts/providers.ts',
  '.github/workflows/ci.yml',
  '.github/actions/local-supabase/action.yml',
  'scripts/dev/supabase-stack.mjs',
  '.github/scripts/ci-changes/detect.mjs',
  '.github/scripts/cypress-e2e/shard.mjs',
  'supabase/migrations/001_new.sql',
  'supabase/config.toml',
];

const MIGRATION_PATHS = [
  'supabase/migrations/001_new.sql',
  'supabase/config.toml',
  'supabase/schema.snapshot.json',
  'scripts/db/dump-schema.mjs',
  '.github/workflows/ci.yml',
  '.github/scripts/ci-changes/detect.test.mjs',
];

describe('classifyChangedPaths', () => {
  it('runs Cypress for every path that feeds the web build or the E2E stack', () => {
    for (const file of CYPRESS_PATHS) {
      assert.equal(classifyChangedPaths([file]).cypress, true, file);
    }
  });

  it('runs Cypress when any one changed path is relevant among unrelated ones', () => {
    assert.equal(classifyChangedPaths(['README.md', 'apps/mcp/src/index.ts', 'apps/web/lib/api.ts']).cypress, true);
  });

  it('runs Cypress for every UI file the coverage gate would measure', () => {
    const uiFiles = [
      'apps/web/app/landing/header.tsx',
      'apps/web/app/api/posts/route.ts',
      'apps/web/app/[locale]/[id]/page.tsx',
      'apps/web/components/account-panel.tsx',
      'apps/web/components/ui/__tests__/account-panel.tsx',
    ].filter(isUiFile);
    assert.ok(uiFiles.length >= 3);
    for (const file of uiFiles) {
      assert.equal(classifyChangedPaths([file]).cypress, true, file);
    }
  });

  it('does not run Cypress for unrelated app, documentation or workflow changes', () => {
    for (const file of [
      'apps/mcp/src/index.ts',
      'supabase/README.md',
      'supabase/schema.snapshot.json',
      'scripts/db/dump-schema.mjs',
      'README.md',
      'docs/overview.md',
      '.github/workflows/mutation.yml',
      '.github/CI.md',
      '.github/scripts/ci-health/report.mjs',
    ]) {
      assert.equal(classifyChangedPaths([file]).cypress, false, file);
    }
  });

  it('does not run Cypress when nothing changed', () => {
    assert.deepEqual(classifyChangedPaths([]), { cypress: false, migrations: false, wakeup: false });
  });

  it('runs migration validation for database and CI definition changes', () => {
    for (const file of MIGRATION_PATHS) {
      assert.equal(classifyChangedPaths([file]).migrations, true, file);
    }
  });

  it('skips migration validation for application, documentation and other workflow changes', () => {
    for (const file of [
      'apps/web/lib/api.ts',
      'apps/web/cypress/e2e/login.cy.ts',
      'README.md',
      'supabase/README.md',
      '.github/workflows/mutation.yml',
      'package.json',
      'scripts/dev/supabase-stack.mjs',
    ]) {
      assert.equal(classifyChangedPaths([file]).migrations, false, file);
    }
  });
});

describe('wakeup job gating', () => {
  it('runs the Worker tests for every path that feeds the Worker or its workspace install', () => {
    for (const file of [
      'apps/wakeup/src/wakeup.ts',
      'apps/wakeup/src/__tests__/alarm.test.ts',
      'apps/wakeup/wrangler.toml',
      'apps/wakeup/project.json',
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'nx.json',
      'tsconfig.base.json',
      '.github/actions/setup-pnpm/action.yml',
      '.github/scripts/ci-changes/detect.mjs',
      '.github/workflows/ci.yml',
    ]) {
      assert.equal(classifyChangedPaths([file]).wakeup, true, file);
    }
  });

  it('skips the Worker tests for the web app, the MCP app, the database and documentation', () => {
    for (const file of [
      'apps/web/lib/metrics/metrics-fire.ts',
      'apps/mcp/src/index.ts',
      'supabase/migrations/130_metrics-missed-marks.sql',
      'README.md',
      '.github/workflows/mutation.yml',
      '.github/workflows/frontend-ci.yml',
    ]) {
      assert.equal(classifyChangedPaths([file]).wakeup, false, file);
    }
  });

  it('runs the Worker tests when any one changed path is the Worker among unrelated ones', () => {
    assert.equal(classifyChangedPaths(['README.md', 'apps/wakeup/README.md']).wakeup, true);
  });
});

describe('changedPaths', () => {
  it('lists deleted and renamed paths so removing a web file still runs Cypress', () => {
    const calls = [];
    const runGit = (args) => {
      calls.push(args);
      return 'apps/web/app/old.tsx\0\0README.md\0';
    };

    assert.deepEqual(changedPaths('base', 'head', runGit), ['apps/web/app/old.tsx', 'README.md']);
    assert.deepEqual(calls, [['diff', '--name-only', '--no-renames', '-z', 'base...head']]);
    assert.ok(!calls[0].some((arg) => arg.startsWith('--diff-filter')));
  });

  it('returns no paths for an empty diff', () => {
    assert.deepEqual(changedPaths('base', 'head', () => ''), []);
  });

  it('does not split paths containing newlines', () => {
    const runGit = () => 'apps/web/lib/odd\nname.ts\0README.md\0';
    assert.deepEqual(changedPaths('base', 'head', runGit), ['apps/web/lib/odd\nname.ts', 'README.md']);
  });

  it('uses unquoted NUL-separated git output for accented migration, web and Worker paths', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ci-changes-'));
    try {
      const git = (args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
      git(['init', '-q']);
      git(['config', 'user.email', 'test@example.com']);
      git(['config', 'user.name', 'Test']);
      git(['config', 'commit.gpgsign', 'false']);
      git(['config', 'core.quotePath', 'true']);

      const migration = 'supabase/migrations/001_café.sql';
      const web = 'apps/web/lib/naïve.ts';
      const worker = 'apps/wakeup/src/ação.ts';
      for (const file of [migration, web, worker]) {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        writeFileSync(path.join(dir, file), 'base\n');
      }
      git(['add', '.']);
      git(['commit', '-q', '-m', 'base']);
      const base = git(['rev-parse', 'HEAD']).trim();

      for (const file of [migration, web, worker]) {
        writeFileSync(path.join(dir, file), 'changed\n');
      }
      git(['add', '.']);
      git(['commit', '-q', '-m', 'head']);
      const head = git(['rev-parse', 'HEAD']).trim();

      assert.equal(
        git(['-c', 'core.quotePath=true', 'diff', '--name-only', '--no-renames', `${base}...${head}`]).includes('"'),
        true,
        'git quotes non-ASCII paths under the default quotePath setting',
      );

      const paths = changedPaths(base, head, (args) => git(args));
      assert.deepEqual([...paths].sort(), [worker, web, migration].sort());
      assert.deepEqual(classifyChangedPaths(paths), { cypress: true, migrations: true, wakeup: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
