import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseVitestList, planShard } from './run-shard.mjs';
import { planDigest } from './shard-tests.mjs';

describe('parseVitestList', () => {
  it('drops the vitest project prefix from each listed file', () => {
    const stdout = '[dom] lib/__tests__/a.test.ts\n[node] app/api/x/__tests__/route.node.test.ts\n';
    assert.deepEqual(parseVitestList(stdout, '/repo/apps/web'), [
      'app/api/x/__tests__/route.node.test.ts',
      'lib/__tests__/a.test.ts',
    ]);
  });

  it('keeps unprefixed lines and skips files outside the app root', () => {
    const stdout = 'lib/__tests__/a.test.tsx\n/elsewhere/b.test.ts\nnot a test\n';
    assert.deepEqual(parseVitestList(stdout, '/repo/apps/web'), ['lib/__tests__/a.test.tsx']);
  });
});

describe('planShard', () => {
  const allFiles = ['a.test.ts', 'b.test.ts', 'c.test.ts', 'd.test.ts'];
  const base = {
    event: 'push',
    changedPaths: [],
    forceAll: false,
    allFiles,
    listedChanged: [],
    listChangedFailed: false,
    shard: 1,
    total: 2,
  };

  it('returns the shard files with the full plan and its digest', () => {
    const plan = planShard({ ...base, timings: { files: { 'a.test.ts': 100 } } });
    assert.deepEqual(plan.files, plan.bins[0]);
    assert.equal(plan.planDigest, planDigest(plan.bins));
    assert.deepEqual(plan.bins.flat().sort(), [...allFiles].sort());
  });

  it('gives different digests when different timings produce different plans', () => {
    const first = planShard({ ...base, timings: { files: { 'a.test.ts': 100, 'b.test.ts': 90 } } });
    const second = planShard({
      ...base,
      timings: { files: { 'c.test.ts': 100, 'd.test.ts': 90 } },
    });
    assert.notDeepEqual(first.bins, second.bins);
    assert.notEqual(first.planDigest, second.planDigest);
  });
});
