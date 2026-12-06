import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__' && entry.name !== 'node_modules') out.push(...sourceFiles(full));
    } else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts') && !entry.name.endsWith('.test.tsx')) {
      out.push(full);
    }
  }
  return out;
}

function rpcNames(): Set<string> {
  const names = new Set<string>();
  for (const base of ['app', 'lib']) {
    for (const file of sourceFiles(join(root, 'apps', 'web', base))) {
      for (const match of readFileSync(file, 'utf8').matchAll(/\.rpc\(\s*'([^']+)'/g)) names.add(match[1] ?? '');
    }
  }
  return names;
}

function migratedFunctions(): Set<string> {
  const dir = join(root, 'supabase', 'migrations');
  expect(existsSync(dir)).toBe(true);
  const names = new Set<string>();
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.sql')) continue;
    for (const match of readFileSync(join(dir, file), 'utf8').matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi)) {
      names.add((match[1] ?? '').toLowerCase());
    }
  }
  return names;
}

function liveFunctions(): Set<string> {
  const dir = join(root, 'supabase', 'migrations');
  const live = new Set<string>();
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    for (const match of readFileSync(join(dir, file), 'utf8').matchAll(/(create\s+(?:or\s+replace\s+)?|drop\s+)function\s+(?:if\s+exists\s+)?(?:public\.)?([a-z_][a-z0-9_]*)/gi)) {
      const name = (match[2] ?? '').toLowerCase();
      if ((match[1] ?? '').toLowerCase().startsWith('drop')) live.delete(name);
      else live.add(name);
    }
  }
  return live;
}

describe('supabase rpc names', () => {
  it('finds the rpc calls and the migrated functions', () => {
    expect(rpcNames().size).toBeGreaterThan(5);
    expect(migratedFunctions().has('delete_slot_if_not_last')).toBe(true);
    expect(rpcNames().has('delete_slot_if_not_last')).toBe(true);
  });

  it('names a function a migration defines in every literal .rpc(...) call', () => {
    const functions = migratedFunctions();
    const unknown = [...rpcNames()].filter((name) => !functions.has(name.toLowerCase()));
    expect(unknown).toEqual([]);
  });

  it('calls no function that the migrations drop without creating it again', () => {
    const live = liveFunctions();
    expect([...rpcNames()].filter((name) => !live.has(name.toLowerCase()))).toEqual([]);
  });
});
