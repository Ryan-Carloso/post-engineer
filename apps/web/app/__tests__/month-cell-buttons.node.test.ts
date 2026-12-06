import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { findRepoRoot } from '../../test/repo-root';

const css = readFileSync(path.join(findRepoRoot(import.meta.url), 'apps/web/app/globals.css'), 'utf8');

describe('month cell buttons', () => {
  it('lifts the global button min height inside day cells, so the day number and "more" fit their row', () => {
    expect(css).toContain('button, a, input, select { min-height: 2.75rem; }');
    expect(css).toContain('[data-posts-calendar-month] [data-date] button { min-height: 0; }');
  });
});
