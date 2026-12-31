import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assessShardCoverage } from './check-shard-coverage.mjs';
import { planDigest } from './shard-tests.mjs';

const total = 4;

function marker(shard, files, plan) {
  return { shard, selected: files.length, files, plan, planDigest: planDigest(plan) };
}

const planA = [['a.test.ts'], ['b.test.ts'], ['c.test.ts'], ['d.test.ts', 'e.test.ts', 'f.test.ts', 'g.test.ts', 'h.test.ts']];
const planB = [['e.test.ts'], ['f.test.ts'], ['g.test.ts'], ['a.test.ts', 'b.test.ts', 'c.test.ts', 'd.test.ts', 'h.test.ts']];

describe('assessShardCoverage', () => {
  it('accepts an empty report only when every shard selected nothing', () => {
    const plan = [[], [], [], []];
    const result = assessShardCoverage({
      markers: [1, 2, 3, 4].map((shard) => marker(shard, [], plan)),
      coverageShards: [],
      total,
    });
    assert.equal(result.ok, true);
  });

  it('fails when a shard that ran tests did not upload coverage', () => {
    const plan = [['a.test.ts'], [], ['b.test.ts'], []];
    const result = assessShardCoverage({
      markers: [
        marker(1, plan[0], plan),
        marker(2, plan[1], plan),
        marker(3, plan[2], plan),
        marker(4, plan[3], plan),
      ],
      coverageShards: [1],
      total,
    });
    assert.equal(result.ok, false);
    assert.match(result.reason, /shard 3 selected 1/);
  });

  it('fails when a marker is missing', () => {
    const result = assessShardCoverage({
      markers: [marker(1, ['a.test.ts'], planA)],
      coverageShards: [1],
      total,
    });
    assert.equal(result.ok, false);
    assert.match(result.reason, /expected 4 shard markers/);
  });

  it('passes when the shard files partition the shared plan and every shard that ran uploaded coverage', () => {
    const result = assessShardCoverage({
      markers: planA.map((files, index) => marker(index + 1, files, planA)),
      coverageShards: [4, 2, 1, 3],
      total,
    });
    assert.equal(result.ok, true);
  });

  it('fails when two shards computed different plans with equal counts, so a file falls in none of them', () => {
    const result = assessShardCoverage({
      markers: [
        marker(1, planA[0], planA),
        marker(2, planB[1], planB),
        marker(3, planB[2], planB),
        marker(4, planB[3], planB),
      ],
      coverageShards: [1, 2, 3, 4],
      total,
    });
    assert.equal(result.ok, false);
    assert.match(result.reason, /plan/);
  });

  it('fails when a shard file list is missing a file from the shared plan', () => {
    const plan = [['a.test.ts'], ['b.test.ts'], ['c.test.ts'], ['d.test.ts', 'e.test.ts']];
    const result = assessShardCoverage({
      markers: [
        marker(1, plan[0], plan),
        marker(2, plan[1], plan),
        marker(3, plan[2], plan),
        marker(4, ['d.test.ts'], plan),
      ],
      coverageShards: [1, 2, 3, 4],
      total,
    });
    assert.equal(result.ok, false);
    assert.match(result.reason, /shard 4/);
    assert.match(result.reason, /e\.test\.ts/);
  });

  it('fails when the same file appears in two shards', () => {
    const result = assessShardCoverage({
      markers: [
        marker(1, ['a.test.ts'], planA),
        marker(2, ['a.test.ts', 'b.test.ts'], planA),
        marker(3, planA[2], planA),
        marker(4, planA[3], planA),
      ],
      coverageShards: [1, 2, 3, 4],
      total,
    });
    assert.equal(result.ok, false);
    assert.match(result.reason, /a\.test\.ts/);
  });

  it('fails when a marker digest does not match its plan', () => {
    const tampered = { ...marker(1, planA[0], planA), planDigest: 'bogus' };
    const result = assessShardCoverage({
      markers: [tampered, marker(2, planA[1], planA), marker(3, planA[2], planA), marker(4, planA[3], planA)],
      coverageShards: [1, 2, 3, 4],
      total,
    });
    assert.equal(result.ok, false);
    assert.match(result.reason, /digest/);
  });

  it('fails closed on a counts-only marker with no file list or plan', () => {
    const result = assessShardCoverage({
      markers: [1, 2, 3, 4].map((shard) => ({ shard, selected: 1 })),
      coverageShards: [1, 2, 3, 4],
      total,
    });
    assert.equal(result.ok, false);
    assert.match(result.reason, /files|plan/);
  });
});
