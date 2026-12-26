import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '../test/repo-root';

describe('vercel.json', () => {
  it('runs functions only in cdg1, which must match the database region (Supabase eu-west-3, Paris)', () => {
    const raw = readFileSync(join(findRepoRoot(import.meta.url), 'apps/web/vercel.json'), 'utf8');
    const config: unknown = JSON.parse(raw);
    expect(config).toHaveProperty('regions', ['cdg1']);
  });
});
