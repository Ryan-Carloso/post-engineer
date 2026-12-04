import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

import { findRepoRoot } from '../../test/repo-root';

const WEB_ROOT = join(findRepoRoot(import.meta.url), 'apps/web');
const SKIPPED_DIRECTORIES = new Set(['node_modules', '.next', '.stryker-tmp', 'coverage', 'coverage-unit']);

function filesUnder(directory: string, accept: (path: string) => boolean): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) return SKIPPED_DIRECTORIES.has(entry.name) ? [] : filesUnder(full, accept);
    return accept(full) ? [full] : [];
  });
}

function isTestFile(path: string): boolean {
  return /\.(ts|tsx|mjs)$/.test(path) && (path.includes('/__tests__/') || /\.test\.(ts|tsx|mjs)$/.test(path));
}

const WORKING_DIRECTORY_CALL = ['process', 'cwd()'].join('.');

function readsWorkingDirectory(source: string): boolean {
  return source.includes(WORKING_DIRECTORY_CALL);
}

function isModule(source: string): boolean {
  return /^(import|export)\s/m.test(source);
}

function reportsUnauthorizedAccount(source: string): boolean {
  return source.includes('reportAccountUnauthorized(');
}

const BARE_CALL_ASSERTION = ['toHaveBeenCalled', '()'].join('');

function assertsLoggerCallWithoutArguments(source: string): boolean {
  return source
    .split('\n')
    .some((line) => /[Ll]ogger(\.error|\.warn|Error|Warn)[A-Za-z]*\)\./.test(line) && line.includes(`).${BARE_CALL_ASSERTION}`) && !line.includes('.not.'));
}

describe('web tests locate repo files without the working directory', () => {
  it('flags a working-directory read and ignores findRepoRoot', () => {
    expect(readsWorkingDirectory(`join(${WORKING_DIRECTORY_CALL}, 'lib')`)).toBe(true);
    expect(readsWorkingDirectory('findRepoRoot(import.meta.url)')).toBe(false);
  });

  it('scans the web test files', () => {
    const files = filesUnder(WEB_ROOT, isTestFile).map((file) => relative(WEB_ROOT, file));
    expect(files).toContain(join('lib', '__tests__', 'repo-conventions.node.test.ts'));
    expect(files.length).toBeGreaterThan(100);
  });

  it('no web test reads the working directory', () => {
    const offenders = filesUnder(WEB_ROOT, isTestFile)
      .filter((file) => readsWorkingDirectory(readFileSync(file, 'utf8')))
      .map((file) => relative(WEB_ROOT, file));
    expect(offenders).toEqual([]);
  });
});

describe('Cypress specs are modules', () => {
  const specs = filesUnder(join(WEB_ROOT, 'cypress'), (path) => path.endsWith('.cy.ts'));

  it('tells a script from a module', () => {
    expect(isModule("describe('x', () => {});\n")).toBe(false);
    expect(isModule("describe('x', () => {});\n\nexport {};\n")).toBe(true);
    expect(isModule("import { a } from './a';\n")).toBe(true);
  });

  it('finds the specs', () => {
    expect(specs.length).toBeGreaterThan(10);
  });

  it('every spec imports or exports, so top-level names never collide across specs', () => {
    const scripts = specs.filter((file) => !isModule(readFileSync(file, 'utf8'))).map((file) => relative(WEB_ROOT, file));
    expect(scripts).toEqual([]);
  });
});

describe('upload handlers report dead accounts', () => {
  const handlers = filesUnder(join(WEB_ROOT, 'lib', 'upload'), (path) => /\/lib\/upload\/[a-z0-9-]+-handler\.ts$/.test(path));

  it('finds the per-network handlers', () => {
    expect(handlers.map((file) => relative(WEB_ROOT, file))).toContain(join('lib', 'upload', 'bluesky-handler.ts'));
    expect(handlers.length).toBeGreaterThan(5);
  });

  it('every handler calls reportAccountUnauthorized', () => {
    const silent = handlers.filter((file) => !reportsUnauthorizedAccount(readFileSync(file, 'utf8'))).map((file) => relative(WEB_ROOT, file));
    expect(silent).toEqual([]);
  });
});

describe('logger assertions check what was logged', () => {
  it('flags a bare call assertion and accepts one with arguments or a negation', () => {
    expect(assertsLoggerCallWithoutArguments(`expect(logger.error).${BARE_CALL_ASSERTION};`)).toBe(true);
    expect(assertsLoggerCallWithoutArguments(`expect(loggerWarn).${BARE_CALL_ASSERTION};`)).toBe(true);
    expect(assertsLoggerCallWithoutArguments("expect(logger.error).toHaveBeenCalledWith('x', cause);")).toBe(false);
    expect(assertsLoggerCallWithoutArguments(`expect(logger.error).not.${BARE_CALL_ASSERTION};`)).toBe(false);
  });

  it('no web test asserts a logger call without its arguments', () => {
    const offenders = filesUnder(WEB_ROOT, isTestFile)
      .filter((file) => assertsLoggerCallWithoutArguments(readFileSync(file, 'utf8')))
      .map((file) => relative(WEB_ROOT, file));
    expect(offenders).toEqual([]);
  });
});
