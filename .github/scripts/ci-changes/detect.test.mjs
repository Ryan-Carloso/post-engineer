import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyChangedPaths } from './detect.mjs';

describe('classifyChangedPaths', () => {
  it('runs Cypress for web and shared build changes', () => {
    for (const file of [
      'apps/web/app/page.tsx',
      'apps/web/cypress/e2e/login.cy.ts',
      'cypress.config.ts',
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      '.npmrc',
      'tsconfig.base.json',
      'nx.json',
      '.github/workflows/ci.yml',
      '.github/actions/local-supabase/action.yml',
      'supabase/migrations/001_new.sql',
      'supabase/config.toml',
      '.github/scripts/ci-changes/detect.mjs',
    ]) {
      assert.equal(classifyChangedPaths([file]).cypress, true, file);
    }
  });

  it('does not run Cypress for unrelated app, migration, or documentation changes', () => {
    for (const file of ['apps/mcp/src/index.ts', 'apps/engine/app/main.py', 'supabase/README.md', 'README.md']) {
      assert.equal(classifyChangedPaths([file]).cypress, false, file);
    }
  });

  it('runs migration validation for database changes', () => {
    for (const file of [
      'supabase/migrations/001_new.sql',
      'supabase/config.toml',
      'supabase/schema.snapshot.json',
      'scripts/db/dump-schema.mjs',
    ]) {
      assert.equal(classifyChangedPaths([file]).migrations, true, file);
    }
  });

  it('skips migration validation for non-schema documentation and app changes', () => {
    assert.equal(classifyChangedPaths(['apps/web/lib/api.ts', 'README.md', 'supabase/README.md']).migrations, false);
  });
});
