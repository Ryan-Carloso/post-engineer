import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from './repo-root.js';

describe('findRepoRoot', () => {
  it('finds the monorepo root from a test file inside the app', () => {
    const root = findRepoRoot(import.meta.url);
    expect(existsSync(join(root, 'pnpm-workspace.yaml'))).toBe(true);
    expect(existsSync(join(root, 'apps', 'web', 'app', 'api'))).toBe(true);
    expect(existsSync(join(root, 'apps', 'mcp', 'src'))).toBe(true);
  });

  it('finds the monorepo root from a Stryker sandbox path below it', () => {
    const root = findRepoRoot(import.meta.url);
    const sandboxUrl = pathToFileURL(
      join(root, 'apps', 'mcp', '.stryker-tmp', 'sandbox-test', 'src', '__tests__', 'web-api-parity.test.ts'),
    ).href;
    expect(findRepoRoot(sandboxUrl)).toBe(root);
  });

  it('throws when no workspace marker exists above the file', () => {
    expect(() => findRepoRoot(pathToFileURL('/tmp/no-such-workspace/file.ts').href)).toThrow(
      'findRepoRoot: pnpm-workspace.yaml not found above',
    );
  });
});
