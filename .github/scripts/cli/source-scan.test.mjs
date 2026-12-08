import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectSources, resolveImport } from './source-scan.mjs';

test('selectSources keeps production web sources only', () => {
  assert.deepEqual(
    selectSources([
      'apps/web/app/api/x/route.ts',
      'apps/web/lib/y.ts',
      'apps/web/lib/__tests__/y.test.ts',
      'apps/web/lib/database.gen.ts',
      'apps/mcp/src/z.ts',
      'apps/web/components/c.tsx',
    ]),
    ['apps/web/app/api/x/route.ts', 'apps/web/lib/y.ts'],
  );
});

test('resolveImport resolves alias and relative specifiers against known files', () => {
  const known = new Set(['apps/web/lib/helper.ts', 'apps/web/app/api/x/sibling.ts']);
  assert.equal(resolveImport('apps/web/app/api/x/route.ts', '@/lib/helper', known), 'apps/web/lib/helper.ts');
  assert.equal(resolveImport('apps/web/app/api/x/route.ts', './sibling', known), 'apps/web/app/api/x/sibling.ts');
  assert.equal(resolveImport('apps/web/app/api/x/route.ts', 'react', known), null);
  assert.equal(resolveImport('apps/web/app/api/x/route.ts', '@/lib/missing', known), null);
});
