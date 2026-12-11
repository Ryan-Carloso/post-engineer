import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const WEB = join(root, 'apps', 'web');
const SKIPPED = new Set(['node_modules', '.next', '__tests__', 'cypress', 'test']);

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    if (SKIPPED.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(name) && !name.includes('.test.') && !name.endsWith('.gen.ts')) files.push(path);
  }
  return files;
}

describe('the daily metrics series job is retired', () => {
  it('leaves no app code reading or writing post_metrics_daily, though its tables stay', () => {
    const offenders = ['app', 'lib', 'components']
      .flatMap((dir) => sourceFiles(join(WEB, dir)))
      .filter((path) => /post_metrics_daily|find_post_metrics_daily_due/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(WEB, path));
    expect(offenders).toEqual([]);
    const snapshot = readFileSync(join(root, 'supabase', 'schema.snapshot.json'), 'utf8');
    expect(snapshot).toContain('post_metrics_daily');
  });

  it('runs no daily series step in the hourly metrics job', () => {
    const jobs = readFileSync(join(WEB, 'lib', 'scheduler-jobs.ts'), 'utf8');
    expect(jobs).not.toMatch(/daily/i);
  });
});
