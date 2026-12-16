import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);

type Resolver = (
  specifier: string,
  context: { parentURL?: string },
  nextResolve: () => Promise<never>,
) => Promise<{ url: string }>;

const loadResolver = async (): Promise<Resolver> => {
  const mod = (await import(join(root, 'apps/web/scripts/ts-resolve.mjs'))) as { resolve: Resolver };
  return mod.resolve;
};

const noNext = async (): Promise<never> => {
  throw new Error('nextResolve must not run for a mapped local specifier');
};

describe('ts-resolve .js specifier mapping', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('maps ./endpoint.js from persona-pipeline.ts onto endpoint.ts', async () => {
    const resolve = await loadResolver();
    const parentURL = pathToFileURL(join(root, 'shared/contracts/persona-pipeline.ts')).href;
    const result = await resolve('./endpoint.js', { parentURL }, noNext);
    expect(result.url).toBe(pathToFileURL(join(root, 'shared/contracts/endpoint.ts')).href);
  });

  it('maps a .js specifier onto a .tsx sibling when no .ts exists', async () => {
    const resolve = await loadResolver();
    const dir = mkdtempSync(join(tmpdir(), 'ts-resolve-'));
    dirs.push(dir);
    writeFileSync(join(dir, 'widget.tsx'), 'export const widget = 1;\n');
    const parentURL = pathToFileURL(join(dir, 'main.ts')).href;
    const result = await resolve('./widget.js', { parentURL }, noNext);
    expect(result.url).toBe(pathToFileURL(join(dir, 'widget.tsx')).href);
  });

  it('still resolves an extensionless specifier onto the .ts sibling', async () => {
    const resolve = await loadResolver();
    const parentURL = pathToFileURL(join(root, 'shared/contracts/persona-pipeline.ts')).href;
    const result = await resolve('./endpoint', { parentURL }, noNext);
    expect(result.url).toBe(pathToFileURL(join(root, 'shared/contracts/endpoint.ts')).href);
  });

  it('falls through to nextResolve when no .ts/.tsx sibling exists', async () => {
    const resolve = await loadResolver();
    const parentURL = pathToFileURL(join(root, 'shared/contracts/persona-pipeline.ts')).href;
    await expect(resolve('./no-such-module.js', { parentURL }, noNext)).rejects.toThrow('nextResolve must not run');
  });
});
